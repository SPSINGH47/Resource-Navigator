import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

afterEach(() => cleanup());

// jsdom does not implement scrolling.
Element.prototype.scrollIntoView = () => {};

// jsdom has no layout, so scrolling is a no-op in tests.
window.scrollTo = () => {};
