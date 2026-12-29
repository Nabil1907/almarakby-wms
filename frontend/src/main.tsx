import '@mantine/core/styles.css';
import './styles/global.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { Providers } from './app/providers';
import { AppRouter } from './app/router';
import { S } from './i18n';
import { applyThemeMode, readThemeMode } from './lib/theme-mode';

// index.html carries the public page's title for search and link previews; the home page sets its own.
document.title = S.systemTitle;

applyThemeMode(readThemeMode());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Providers>
      <AppRouter />
    </Providers>
  </React.StrictMode>,
);
