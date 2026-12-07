import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { requestPersistentStorage } from './db/database';
import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/dashboard.css';
import './styles/accounts.css';
import './styles/bills.css';
import './styles/spending.css';
import './styles/paycheck.css';
import './styles/debt.css';
import './styles/savings.css';
import './styles/calendar.css';
import './styles/reports.css';
import './styles/automation.css';

// Ask the browser to keep our data even when storage is low (silently ignored if unsupported).
void requestPersistentStorage().catch(() => undefined);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
