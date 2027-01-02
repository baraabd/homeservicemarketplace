// Load local face definitions with the document, before the async app stylesheet.
import './styles/fonts.css';
import { createRecovery } from './lib/startup-recovery';

// This small entry does not depend on React, the router or the native bridge.
const recover = createRecovery();
void import('./main').then(({ start }) => start(recover)).catch(recover);
