import { check } from './game.mjs';

const STATION_KEY = '!station'; // Cannot collide with a six-letter room code.
const DAY = 24 * 60 * 60 * 1000;
const DAILY_ROOMS = 150;
const WRITE_CUTOFF = 70000;
const WRITE_WARNINGS = [50000, 70000, 90000];
const TICKET_LIFETIME = 90000;

// Keep the latest station-wide write estimate on the row we were already
// saving. On wake, take the greatest value for the current UTC day. Deleting
// a room checkpoints the value on the station row before its state is lost.
// This counts our storage calls only, not other Workers or account billing.
export class StationLedger {
  constructor(kv, rooms) {
    this.kv = kv;
    const saved = rooms.get(STATION_KEY);
    rooms.delete(STATION_KEY);
    this.tickets = new Map(saved?.tickets);
    this.rollDay();
    if (saved?.day === this.day) {
      this.admitted = saved.admitted;
      this.writes = saved.writes;
    }
    for (const room of rooms.values()) {
      if (room.stationDay === this.day) this.writes = Math.max(this.writes, room.stationWrites);
    }
  }

  rollDay() {
    const day = Math.floor(Date.now() / DAY);
    if (day === this.day) return;
    this.day = day;
    this.admitted = 0;
    this.writes = 0;
  }

  count(rows) {
    this.rollDay();
    const previous = this.writes;
    this.writes += rows;
    for (const threshold of WRITE_WARNINGS) {
      if (previous < threshold && this.writes >= threshold) {
        console.warn('Cluedo estimated SQLite writes', {
          utcDate: new Date(this.day * DAY).toISOString().slice(0, 10), threshold, writes: this.writes,
        });
      }
    }
  }

  checkpoint(extraRows = 0) {
    this.count(1 + extraRows);
    this.kv.put(STATION_KEY, {
      day: this.day, admitted: this.admitted, writes: this.writes, tickets: [...this.tickets],
    });
  }

  save(room) {
    this.count(1);
    room.stationDay = this.day;
    room.stationWrites = this.writes;
    this.kv.put(room.code, room);
  }

  remove(room) {
    this.kv.delete(room.code);
    this.checkpoint(1);
  }

  checkBudget() {
    this.rollDay();
    check(this.admitted < DAILY_ROOMS && this.writes < WRITE_CUTOFF, 'dailyLimit');
  }

  issue(ticket) {
    check(this.tickets.size < 36 && !this.tickets.has(ticket), 'busy');
    this.tickets.set(ticket, Date.now() + TICKET_LIFETIME);
    this.checkpoint();
  }

  consume(ticket) {
    return this.tickets.get(ticket) > Date.now() && this.tickets.delete(ticket);
  }

  admit() {
    this.rollDay();
    this.admitted++;
    this.checkpoint();
  }

  expireTickets(now) {
    const size = this.tickets.size;
    for (const [ticket, expires] of this.tickets) {
      if (expires <= now) this.tickets.delete(ticket);
    }
    if (size !== this.tickets.size) this.checkpoint();
  }
}
