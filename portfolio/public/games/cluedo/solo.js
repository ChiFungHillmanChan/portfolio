import { act, addPlayer, createRoom, restoreBoard, verdict, view } from './engine.js';
import { notify, read, save, t } from './ui.js';
import { preferences } from './settings.js';
import { playableHere } from './availability.js';

// A local game has no socket, host key, shared capacity or external room code.
// Only the human's projected view goes to the UI, exactly as in multiplayer.
export function singlePlayer(onState, onFinished) {
  let game;
  const online = new Set([0]);

  function publish() {
    const human = game.players[0];
    // An eliminated detective watches the remaining players and still
    // answers suggestions. Only a solved case or last survivor ends play.
    if (game.phase === 'finished') {
      const result = verdict(game, human);
      game = null;
      save('solo', null);
      onFinished(result);
      return;
    }
    save('solo', game);
    const state = view(game, human, online);
    onState({ ...state, solo: true, solution: null });
  }

  function send(action) {
    const host = game.players[0];
    try {
      act(game, host, action, online);
      publish();
    } catch (error) {
      if (!error.reason) throw error;
      notify(t(error.message, '未能執行，請再試。'));
    }
  }

  return {
    send,
    start(size = 3, settings = preferences(), scene = 'manor') {
      if (!playableHere(scene)) return;
      game = createRoom('', size, settings, scene);
      const host = addPlayer(game, t('You', '你'));
      while (game.players.length < size) act(game, host, { type: 'bot' }, online);
      history.replaceState(null, '', location.pathname + '?solo');
      send({ type: 'start' });
    },
    resume() {
      const previous = read('solo');
      if (!previous?.gameId || !playableHere(previous.scene) ||
          previous.code !== '' || previous.players?.length !== previous.size) return false;
      if (previous.scene === 'studio') restoreBoard(previous);
      game = previous;
      publish();
      return true;
    },
    exit() {
      game = null;
      save('solo', null);
      onState(null);
    }
  };
}
