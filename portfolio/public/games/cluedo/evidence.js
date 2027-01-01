// Keep each painting centred while trimming the hairline between adjacent
// cells. Background positions are percentages of the sheet's excess width.
const zoom = 1.03;
function offset(cell, count) {
  const start = cell * zoom + (zoom - 1) / 2;
  return (100 * start / (count * zoom - 1)).toFixed(4) + '%';
}

export function artwork(id) {
  const sheet = id < 6 ? 'people' : id < 12 ? 'weapons' : 'locations';
  const rows = id < 12 ? 2 : 3;
  const cell = id < 12 ? id % 6 : id - 12;
  const x = offset(cell % 3, 3);
  const y = offset(Math.floor(cell / 3), rows);
  return `<span class="art art-${sheet}" aria-hidden="true"
    style="background-size:${300 * zoom}% ${rows * 100 * zoom}%;background-position:${x} ${y}"></span>`;
}
