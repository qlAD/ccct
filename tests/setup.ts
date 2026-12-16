import '@testing-library/jest-dom/vitest';

// jsdom does not implement scrolling; stub it so view effects do not log noise.
window.scrollTo = (() => {}) as typeof window.scrollTo;
