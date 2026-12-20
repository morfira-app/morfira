// The built-in checks register themselves on import — whoever runs the check imports here.
import './pruefungen.js';
import './core-pruefungen.js';
import './connector-konten.js';
import './connector-gueltig.js';
import './bestandteile.js';
import './inbetriebnahme.js';

export * from './register.js';
export * from './bewertungen.js';
export * from './bewertungen-phase2.js';
export * from './core-bewertung.js';
export { coreStatusFuerCheck, verwirfCoreStatusFuerCheck } from './core-pruefungen.js';
export { alarmEmpfaengerBefund } from './pruefungen.js';
