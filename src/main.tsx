import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/query/client';
import { UIProvider } from './contexts/UIContext';
import { WorkspaceProvider } from './contexts/WorkspaceContext';
import { App } from './App';
import './styles.css';

const container = document.getElementById('app');
if (!container) throw new Error('Missing #app container');

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <UIProvider>
        <WorkspaceProvider>
          <App />
        </WorkspaceProvider>
      </UIProvider>
    </QueryClientProvider>
  </StrictMode>,
);
