/** Lit un robots.txt et dit si une adresse peut être visitée (RFC 9309 : la règle la plus longue gagne, « Allow » en cas d'égalité). */
export function robotsRules(text: string, agent: string): (path: string) => boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let open = false;
  for (const line of text.split(/\r?\n/)) {
    const match = line.replace(/#.*/, "").match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!match) continue;
    const key = match[1]!.toLowerCase(), value = match[2]!;
    if (key === "user-agent") {
      if (!open) groups.push({ agents: [], rules: [] });
      groups.at(-1)!.agents.push(value.toLowerCase());
      open = true;
    } else if (key === "allow" || key === "disallow") {
      open = false;
      if (value) groups.at(-1)?.rules.push({ allow: key === "allow", path: value });
    }
  }
  const own = groups.filter((g) => g.agents.includes(agent.toLowerCase()));
  const rules = (own.length ? own : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  const compiled = rules.map((r) => ({
    ...r,
    pattern: new RegExp(`^${r.path.replace(/\$$/, "").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*")}${r.path.endsWith("$") ? "$" : ""}`),
  }));
  return (path) => {
    const hits = compiled.filter((r) => r.pattern.test(path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow));
    return hits[0]?.allow ?? true;
  };
}
