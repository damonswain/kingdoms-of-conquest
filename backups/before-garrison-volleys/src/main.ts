import { App } from './ui/app';

declare global { interface Window { __app: App } }
window.__app = new App();
