import { requestExpandedMode } from '@devvit/web/client';

const start = document.querySelector<HTMLButtonElement>('#start-button')!;
const status = document.querySelector<HTMLElement>('#status')!;

start.addEventListener('click', async (event) => {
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
