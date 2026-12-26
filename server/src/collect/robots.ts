/** Groupes de règles qui s'adressent à ce robot, ou à défaut à tous. */
function ownGroups(text: string, agent: string) {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[]; delay: number }[] = [];
  let open = false;
  for (const line of text.split(/\r?\n/)) {
    const match = line.replace(/#.*/, "").match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!match) continue;
    const key = match[1]!.toLowerCase(), value = match[2]!;
    if (key === "user-agent") {
      if (!open) groups.push({ agents: [], rules: [], delay: 0 });
      groups.at(-1)!.agents.push(value.toLowerCase());
      open = true;
    } else if (key === "allow" || key === "disallow") {
      open = false;
      if (value) groups.at(-1)?.rules.push({ allow: key === "allow", path: value });
    } else if (key === "crawl-delay") {
      open = false;
      const group = groups.at(-1);
      if (group) group.delay = Number(value) || 0;
    }
  }
  const own = groups.filter((g) => g.agents.includes(agent.toLowerCase()));
  return own.length ? own : groups.filter((g) => g.agents.includes("*"));
}

/** Attente demandée entre deux pages, en millisecondes. */
export const crawlDelay = (text: string, agent: string) => Math.max(0, ...ownGroups(text, agent).map((g) => g.delay)) * 1000;

/** Dit si une adresse peut être visitée (RFC 9309 : la règle la plus longue gagne, « Allow » en cas d'égalité). */
export function robotsRules(text: string, agent: string): (path: string) => boolean {
  const rules = ownGroups(text, agent).flatMap((g) => g.rules);
  const compiled = rules.map((r) => ({
    ...r,
    pattern: new RegExp(`^${r.path.replace(/\$$/, "").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*")}${r.path.endsWith("$") ? "$" : ""}`),
  }));
  return (path) => {
    const hits = compiled.filter((r) => r.pattern.test(path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow));
    return hits[0]?.allow ?? true;
  };
}
