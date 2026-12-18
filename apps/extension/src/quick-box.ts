/**
 * The Windows quick-add box's reader (spec 0028 §F), bundled into `apps/desktop/ui/understood.js` as the global
 * `orvynUnderstood`: the chips (`understood`) and the capture router with the same helpers the popup uses, so the box
 * previews and saves the same thing as the web, the phone and the extension. Rules only, offline.
 */
export { chipLabel, repeatLabel, understood } from './understood';
export { addLabel, detail, featuresFor, KIND_LABEL, route, saves, toSave, webPath } from './route';
