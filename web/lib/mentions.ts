export type Person = { person: string; name: string; names: string[]; me: boolean };
export type Mention = { p: string; name: string };

/**
 * Who a text tags with "@name". People can share a name, so later namesakes are "@dada (2)", the same
 * as the panel shows them. Worked out here, not in the browser, so tags written by AI agents count too.
 */
export function mentionsIn(text: string, people: Person[]): Mention[] {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const labels = people.flatMap((p, i) => p.names.map(n => {
    const before = people.slice(0, i).filter(q => q.names.some(m => same(m, n))).length;
    return { p: p.person, me: p.me, label: `@${n.trim()}${before ? ` (${before + 1})` : ''}`.toLowerCase() };
  })).sort((a, b) => b.label.length - a.label.length); // "@Ann Lee" before "@Ann"
  const low = text.toLowerCase(), found = new Map<string, Mention>();
  for (let i = low.indexOf('@'); i >= 0; i = low.indexOf('@', i + 1)) {
    if (i && /[\p{L}\p{N}._-]/u.test(low[i - 1])) continue; // an email address
    const hit = labels.find(l => low.startsWith(l.label, i) && !/^[\p{L}\p{N}]/u.test(low.slice(i + l.label.length)));
    if (hit && !hit.me) found.set(hit.p + hit.label, { p: hit.p, name: text.slice(i + 1, i + hit.label.length) });
  }
  return [...found.values()].slice(0, 20);
}
