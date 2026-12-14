import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Boot } from './boot';
import './styles.css';
import { installErrorReporting } from './lib/report';

import { initTheme } from './lib/theme';
import { registerServiceWorker } from './lib/pwa';

installErrorReporting();
initTheme();
registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Boot />
    </BrowserRouter>
  </StrictMode>,
);
