import { context, requestExpandedMode } from '@devvit/web/client';

const startButton = document.getElementById('start-button') as HTMLButtonElement | null;
const titleElement = document.getElementById('title') as HTMLHeadingElement | null;

if (startButton) {
  startButton.addEventListener('click', (event) => {
    void requestExpandedMode(event, 'game');
  });
}

if (titleElement) {
  titleElement.textContent = context.username
    ? `Case File for ${context.username}`
    : 'r/CaseClosed';
}
