/** Which of my details answers which question (spec 0036). Rules only: this proof has no AI. No rule, no answer: it asks. */
export const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim();

/** The option that means `want`, or null. Whole words only, so "No" is never "Not sure". */
export function bestOption(want, options) {
  const w = norm(want);
  if (!w) return null;
  const n = options.map(norm);
  let i = n.indexOf(w);
  if (i >= 0) return options[i];
  const only = (test) => {
    const hits = n.flatMap((o, k) => (o && test(o) ? [k] : []));
    return hits.length === 1 ? options[hits[0]] : null;
  };
  return (
    only((o) => o.startsWith(`${w} `)) ??
    only((o) => w.startsWith(`${o} `)) ??
    only((o) => ` ${o} `.includes(` ${w} `))
  );
}

const plain = (label) =>
  label
    .replace(/^(what('?s| is) your|your|please (enter|provide|share) your|enter your)\s+/i, '')
    .replace(/\s*\((optional|required)\)\s*$/i, '')
    .replace(/[?:.\s]+$/, '')
    .trim();

const RULES = [
  [/^(legal )?(first|given) name(\(s\))?|^given name/i, 'first_name'],
  [/^(legal )?(last|family) name|^surname/i, 'last_name'],
  [/^preferred (first )?name$/i, 'first_name'],
  [/^(full |legal |your )?name$/i, 'full_name'],
  [/^e-?mail( address)?$/i, 'email'],
  [/^(country )?phone (device )?type$/i, 'phone_type'],
  [/^country (\/ territory )?phone code$/i, 'phone_country'],
  [/^phone extension/i, null],
  [/^(phone|mobile|telephone|contact number)( number)?$/i, 'phone'],
  [/linked ?in/i, 'linkedin'],
  [/git ?hub/i, 'github'],
  [/^(portfolio|website|personal (web)?site)/i, 'website'],
  [/^address line 1$|^street( address)?$/i, 'address_line1'],
  [/^(postal|zip|pin) ?code/i, 'postal_code'],
  [/^state$|^province/i, 'state'],
  [/^(current )?(location|city)( \(city\))?$|^city|^where are you (currently )?(based|located)/i, 'city'],
  [/^country( of residence)?$|^country ?\/ ?(territory|region)$/i, 'country'],
  [/^(current|most recent) (company|employer)$/i, 'current_company'],
  [/^(current|most recent) (job )?title$/i, 'current_title'],
  [/^(school|university|college|institution)( name)?$|^school or university$/i, 'school'],
  [/^degree$/i, 'degree'],
  [/^(discipline|major|field of study)$/i, 'discipline'],
  [/^(overall )?(result \()?(gpa|cgpa)\b/i, 'gpa'],
  [/notice period/i, 'notice_period'],
];

const EEO =
  /\b(gender|race|ethnic\w*|veteran|disabilit\w*|sexual orientation|transgender|pronouns?|hispanic|latin\w*)\b/i;
const DECLINE =
  /(decline|prefer not|(don.?t|do not) (wish|want) to|not to (say|answer|disclose)|rather not|not declared)/i;
// the most binding first: "I agree to the terms, including arbitration" is an arbitration agreement
const BINDING =
  /arbitrat|class[- ]action|jury trial|background (check|screen|investigation|verification)|criminal|credit (check|report)|drug (test|screen)|consumer report|non-?compete|non-?solicit|non-?disclosure|\bnda\b|text messages?|\bsms\b|marketing|talent (community|pool)|future (job|opportunit)/i;
const PLAIN_CONSENT =
  /privacy|personal (data|information)|data (protection|processing)|\b(true|accurate|complete and correct)\b|certify/i;

export const answerKey = (label) => norm(label).slice(0, 300);

/**
 * → { value, source } or { ask: why } for a field that must be answered, or null for one that may stay empty.
 */
export function answer(field, me) {
  const label = plain(field.label);
  const known = me.answers?.[answerKey(field.label)];
  if (known !== undefined) return { value: known, source: 'you answered this before' };

  if (field.type === 'file') {
    if (
      /resume|\bcv\b|curriculum/i.test(label) ||
      /^(upload a file|select files?|attach)/i.test(label) ||
      !label
    )
      return me.resume ? { file: me.resume, source: 'resume' } : { ask: 'no resume chosen yet' };
    return field.required ? { ask: 'which file?' } : null;
  }
  if (field.type === 'checkbox') {
    if (!field.required) return null; // an optional tick is never given for me
    if (BINDING.test(field.label)) return { ask: 'a legal agreement: yours to give' };
    return PLAIN_CONSENT.test(field.label)
      ? { value: 'yes', source: 'consent: privacy or truthfulness' }
      : { ask: 'an agreement: yours to give' };
  }
  for (const [re, key] of RULES) {
    if (!re.test(label)) continue;
    const v = key && me.facts?.[key];
    if (v) return { value: String(v), source: `my ${key.replace(/_/g, ' ')}` };
    return field.required
      ? { ask: key ? `not in my details: ${key.replace(/_/g, ' ')}` : 'not known' }
      : null;
  }
  if (EEO.test(label) && !/authori[sz]|sponsor/i.test(label))
    return { decline: true, source: 'prefer not to say' };
  return field.required ? { ask: 'no rule answers this' } : null;
}

export const declineIn = (options) => options.find((o) => DECLINE.test(o)) ?? null;
