import { norm } from './text';

/**
 * Is every claim in an AI answer mine? (spec 0036: "code refuses a number, employer, date or skill that is not there").
 * Strict on purpose: a good answer refused costs one more try; an invented one could cost the job.
 */
const SKILLS =
  'kubernetes k8s docker terraform ansible helm kafka rabbitmq spark hadoop airflow snowflake databricks redshift bigquery dbt golang go rust java kotlin swift scala ruby rails php laravel django flask fastapi spring springboot node nodejs express nestjs nextjs react reactjs angular vue vuejs svelte typescript javascript python graphql grpc rest redis postgres postgresql mysql mongodb dynamodb cassandra elasticsearch opensearch neo4j aws azure gcp lambda ec2 s3 firebase supabase flutter dart android ios pytorch tensorflow keras langchain langgraph llamaindex huggingface rag mlops kubeflow sagemaker vertex pandas numpy scikit selenium cypress playwright jenkins circleci prometheus grafana datadog sentry linux bash c++ c# .net dotnet unity unreal solidity webrtc websocket websockets oauth saml sap salesforce tableau powerbi looker figma jira'.split(
    ' ',
  );
const TWO = new Set([
  'go',
  'rest',
  'express',
  'spring',
  'swift',
  'dart',
  'rails',
  'spark',
  'lambda',
  'vertex',
  'unity',
  'looker',
  'flask',
  'helm',
  'sentry',
  'bash',
  'rust',
  'scala',
  'ruby',
]);
const NUMBER: Record<string, string> = {
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  twelve: '12',
  fifteen: '15',
  twenty: '20',
  hundred: '100',
  thousand: '1000',
  million: '1000000',
};
const nums = (s: string) =>
  new Set((s.replace(/(\d),(?=\d)/g, '$1').match(/\d+(\.\d+)?/g) ?? []).map((n) => String(Number(n))));

export interface Ground {
  /** my profile, without the careful parts */
  mine: string;
  /** the job and the question: may be named, never claimed as mine */
  job: string;
  company: string;
  role?: string;
}
/** Opens with what the person has not done. True or not, it is no way to begin an answer. */
export const opensWeak = (answer: string): boolean =>
  /^(honestly,? |to be (honest|straightforward),? |while |although |though )?(i|my (\w+ )?(background|experience|work|profile))( (currently|yet|personally))? ?(don['’]?t|do(es)? not|doesn['’]?t|haven['’]?t|have(n['’]t)? (not|no|never)|has(n['’]t| not)|['’]ve (not|never)|lack|am (not|missing)|['’]m not|did not|didn['’]?t)\b/i.test(
    answer.trim(),
  );

/** Says so anywhere: worth one more try without it. */
export const saysWeak = (answer: string): boolean => answer.split(/(?<=[.!?])\s+/).some((s) => opensWeak(s));

export function groundProblems(answer: string, g: Ground): string[] {
  const out: string[] = [];
  const mineN = nums(g.mine);
  const jobN = nums(g.job);
  const spelled = [
    ...answer.matchAll(
      /\b(two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|hundred|thousand|million)\b(?=[\s-]+(\w+))/gi,
    ),
  ]
    // "two things", "one of three reasons" count words of the sentence, not of my life
    .filter((m) =>
      /^(years?|months?|weeks?|days?|people|users?|customers?|clients?|apps?|projects?|teams?|engineers?|developers?|products?|companies|hours?|times|percent|requests?|members?|internships?)$/i.test(
        m[2]!,
      ),
    )
    .map((m) => NUMBER[m[1]!.toLowerCase()]!);
  const said = new Set([...nums(answer), ...spelled]);
  const words = norm(g.mine);
  const company = norm(g.company);
  const jobW = ` ${norm(g.job)} `;
  for (const n of said) {
    if (mineN.has(n)) continue;
    const word = Object.entries(NUMBER).find(([, v]) => v === n)?.[0];
    if (word && ` ${words} `.includes(` ${word} `)) continue;
    // a number from the job may be repeated only as the job's ("your 40 million users"), never as mine
    if ((jobN.has(n) || (word && jobW.includes(` ${word} `))) && !claimed(answer, [n, word], company))
      continue;
    out.push(`the number ${n} is not in the profile`);
  }
  const mineW = ` ${words} `;
  const lower = ` ${answer
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#.]+/gu, ' ')
    .replace(/\.(?=\s|$)/g, ' ')} `;
  for (const s of SKILLS) {
    if (!lower.includes(` ${s} `)) continue;
    if (
      TWO.has(s) &&
      !new RegExp(`(^|[^\\p{L}])${s[0]!.toUpperCase()}${s.slice(1)}(?![\\p{L}])`, 'u').test(answer)
    )
      continue;
    if (
      s === 'go' &&
      !/\bGo\b(?!\s+(to|for|on|into|back|through))/.test(answer.replace(/(^|[.!?]\s+)Go\b/g, '$1'))
    )
      continue;
    const n = norm(s);
    if (
      mineW.includes(` ${n} `) ||
      mineW.includes(` ${n.replace(/js$/, ' js')} `) ||
      mineW.includes(` ${n}js `) ||
      mineW.includes(` ${n} js `)
    )
      continue;
    if (alias(n).some((a) => mineW.includes(` ${a} `))) continue;
    if (` ${company} `.includes(` ${n} `)) continue;
    out.push(`${s} is not in the profile`);
  }
  // names: a capital in the middle of a sentence that neither I nor the job ever said
  const known = ` ${words} ${norm(g.job)} ${company} ${norm(g.role)} `;
  for (const m of answer.matchAll(
    /(?<=[\p{Ll}\d,;:]\s)((?:\p{Lu}[\p{L}\p{N}&.'-]*)(?:\s+\p{Lu}[\p{L}\p{N}&.'-]*)*)/gu,
  )) {
    const name = m[1]!.replace(/['’]s$/, '').replace(/[.'-]+$/, '');
    if (/^(I|I'm|I’m|I've|I’ve|I'd|I’d|I'll|I’ll|A|The|English|Hindi)$/.test(name)) continue;
    const parts = norm(name)
      .split(' ')
      .filter((w) => w.length > 1);
    if (parts.length && parts.some((p) => !known.includes(` ${p}`)))
      out.push(`“${name}” is not in the profile or the job`);
  }
  return [...new Set(out)].slice(0, 8);
}
/** The number is said of me: "I"/"my" stands before it with neither the employer nor "you" in between. */
function claimed(answer: string, forms: (string | undefined)[], company: string): boolean {
  return answer.split(/[.!?]\s+|\n/).some((sentence) => {
    const s = ` ${norm(sentence)} `;
    return forms.some((x) => {
      const at = x ? s.indexOf(` ${norm(x)} `) : -1;
      if (at < 0) return false;
      const before = s.slice(0, at + 1);
      const me = Math.max(...[' i ', ' my ', ' we ', ' our ', ' me '].map((w) => before.lastIndexOf(w)));
      const them = Math.max(
        ...[' you ', ' your ', ...(company ? [` ${company} `] : [])].map((w) => before.lastIndexOf(w)),
      );
      return me >= 0 && me > them;
    });
  });
}
const ALIAS: string[][] = [
  ['postgres', 'postgresql'],
  ['node', 'nodejs', 'node js'],
  ['react', 'reactjs'],
  ['go', 'golang'],
  ['k8s', 'kubernetes'],
  ['websocket', 'websockets'],
  ['aws', 'amazon web services'],
  ['gcp', 'google cloud'],
  ['nextjs', 'next js', 'next'],
  ['nestjs', 'nest js'],
  ['vue', 'vuejs'],
  ['rest', 'restful'],
  ['huggingface', 'hugging face'],
  ['dotnet', 'net'],
];
const alias = (s: string) => ALIAS.find((a) => a.includes(s)) ?? [];

/** One of these skills is claimed although I only read about it. */
export const claimsNever = (answer: string, never: string[]) =>
  never.filter((n) => norm(n).length > 2 && ` ${norm(answer)} `.includes(` ${norm(n)} `));
