import { requestExpandedMode } from '@devvit/web/client';
import { mountPlayerMenu } from './player-menu';

const start = document.querySelector<HTMLButtonElement>('#start-button')!;
const status = document.querySelector<HTMLElement>('#status')!;
mountPlayerMenu(document.querySelector<HTMLElement>('#player-slot')!, 'splash');

start.addEventListener('click', async (event) => {
  if (event.defaultPrevented) return;
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    location.assign('./index.html');
    return;
  }
  start.disabled = true;
  status.textContent = '';
  try {
    await requestExpandedMode(event, 'game');
  } catch {
    status.textContent = 'Could not open the studio. Try again.';
  } finally {
    start.disabled = false;
  }
});
