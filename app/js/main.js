import { html, render } from './ui/h.js';
import { App } from './ui/app.js';
import * as store from './core/store.js';

render(html`<${App} />`, document.getElementById('app'));
store.start();
