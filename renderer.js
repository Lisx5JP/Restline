const fill = document.getElementById('fill');
let currentState = null;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function interpolateColor(progress) {
  return '#cb7be4';
}

function getElapsedMs(now, state) {
  if (!state || !state.startTimeMs) return 0;
  if (state.status === 'finished') return state.durationMs;
  if (state.status === 'paused' && state.pauseStartMs) {
    return Math.max(0, state.pauseStartMs - state.startTimeMs - state.pausedMs);
  }
  return Math.max(0, now - state.startTimeMs - state.pausedMs);
}

function render() {
  if (!currentState) {
    requestAnimationFrame(render);
    return;
  }

  const now = Date.now();
  const duration = Math.max(1, currentState.durationMs || 1);
  const elapsed = getElapsedMs(now, currentState);
  const progress = clamp(elapsed / duration, 0, 1);
  const color = interpolateColor(progress);
  const minPixels = 4;
  const minProgress = minPixels / Math.max(1, window.innerWidth);
  const isActive = currentState.status === 'running' || currentState.status === 'paused' || currentState.status === 'finished';
  const renderProgress = isActive && progress > 0 && progress < minProgress ? minProgress : progress;

  document.documentElement.style.setProperty('--bar-color', color);
  fill.style.width = `${(renderProgress * 100).toFixed(3)}%`;

  requestAnimationFrame(render);
}

window.timerAPI.getState().then((state) => {
  currentState = state;
  render();
});

window.timerAPI.onState((state) => {
  currentState = state;
});
