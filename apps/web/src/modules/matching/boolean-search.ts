/**
 * Pure, safe Boolean search generator, tokenizer, recursive-descent parser & validator.
 * Zero SQL/shell execution: parsed ASTs are strictly converted to parameterized Drizzle
 * ILIKE expressions on the backend or evaluated safely in memory.
 */

export interface BooleanSearchInput {
  jobTitle?: string;
  alternativeTitles?: string[];
  requiredSkills?: string[];
  preferredSkills?: string[];
  technologies?: string[];
  excludedTerms?: string[];
  minExperienceYears?: number | null;
  maxExperienceYears?: number | null;
  location?: string;
  employmentPreferences?: string[];
  originalRequirement?: string;
}

export interface BooleanSearchTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  input: BooleanSearchInput;
}

export const BOOLEAN_SEARCH_TEMPLATES: readonly BooleanSearchTemplate[] = [
  {
    id: "data-engineer",
    name: "Data Engineer",
    category: "Data & Analytics",
    description: "Modern Python/PySpark data platform engineering stack.",
    input: {
      jobTitle: "Data Engineer",
      alternativeTitles: ["ETL Developer", "Data Platform Engineer"],
      requiredSkills: ["Python", "PySpark", "SQL"],
      preferredSkills: ["Snowflake", "Databricks", "BigQuery"],
      technologies: ["Airflow", "dbt"],
      excludedTerms: ["Intern"],
      minExperienceYears: 4,
      maxExperienceYears: 10,
      employmentPreferences: ["C2C", "W2"],
    },
  },
  {
    id: "fullstack-ts",
    name: "Full-Stack TypeScript",
    category: "Web Engineering",
    description: "React/Next.js + Node.js/PostgreSQL full-stack engineer.",
    input: {
      jobTitle: "Full Stack Engineer",
      alternativeTitles: ["Full-Stack Developer", "Software Engineer"],
      requiredSkills: ["TypeScript", "React", "Node.js"],
      preferredSkills: ["Next.js", "PostgreSQL"],
      technologies: ["Docker", "Kubernetes"],
      excludedTerms: [],
      minExperienceYears: 3,
      maxExperienceYears: 8,
      employmentPreferences: ["W2", "FULL_TIME"],
    },
  },
  {
    id: "cloud-devops",
    name: "Cloud & DevOps Engineer",
    category: "Infrastructure",
    description: "GCP/AWS Kubernetes & Terraform platform reliability.",
    input: {
      jobTitle: "DevOps Engineer",
      alternativeTitles: ["Site Reliability Engineer", "Platform Engineer"],
      requiredSkills: ["Kubernetes", "Terraform"],
      preferredSkills: ["GCP", "AWS"],
      technologies: ["CI/CD", "GitHub Actions", "Prometheus"],
      excludedTerms: ["Support Only"],
      minExperienceYears: 5,
      maxExperienceYears: 12,
      employmentPreferences: ["C2C", "W2", "FULL_TIME"],
    },
  },
  {
    id: "java-backend",
    name: "Java Microservices",
    category: "Backend",
    description: "Enterprise Spring Boot & distributed messaging services.",
    input: {
      jobTitle: "Java Developer",
      alternativeTitles: ["Java Backend Engineer", "Backend Engineer"],
      requiredSkills: ["Java", "Spring Boot"],
      preferredSkills: ["Kafka", "PostgreSQL"],
      technologies: ["Microservices", "REST API", "Docker"],
      excludedTerms: [],
      minExperienceYears: 4,
      maxExperienceYears: 10,
      employmentPreferences: ["C2C", "W2"],
    },
  },
  {
    id: "qa-automation",
    name: "QA Automation Engineer",
    category: "Quality Engineering",
    description: "Playwright/Selenium & API automated testing specialist.",
    input: {
      jobTitle: "QA Automation Engineer",
      alternativeTitles: ["SDET", "Test Automation Engineer"],
      requiredSkills: ["Playwright", "Selenium", "API Testing"],
      preferredSkills: ["TypeScript", "Python"],
      technologies: ["Postman", "CI/CD"],
      excludedTerms: ["Manual Only"],
      minExperienceYears: 3,
      maxExperienceYears: 9,
      employmentPreferences: ["W2", "FULL_TIME"],
    },
  },
];

function cleanTerms(values: readonly string[] | undefined): string[] {
  if (!values) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim().replace(/["()]/g, "");
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

function formatTerm(term: string): string {
  const needsQuotes = /\s|-|\//.test(term) || /^(AND|OR|NOT)$/i.test(term);
  return needsQuotes ? `"${term}"` : term;
}

function formatOrGroup(terms: readonly string[]): string {
  if (terms.length === 0) return "";
  if (terms.length === 1) return formatTerm(terms[0]!);
  return `(${terms.map(formatTerm).join(" OR ")})`;
}

export interface GeneratedBooleanQuery {
  query: string;
  originalRequirement: string | null;
  metadata: {
    minExperienceYears: number | null;
    maxExperienceYears: number | null;
    location: string | null;
    employmentPreferences: string[];
    preferredSkillsNote: string[];
  };
}

/**
 * Builds an editable, readable multi-line Boolean query from structured job inputs.
 * Preferred skills are kept strictly optional in `metadata.preferredSkillsNote` and are
 * NOT added as mandatory AND filters (only emitted as a standalone OR group if no title,
 * required skill, or technology was supplied at all).
 */
export function generateBooleanQuery(input: BooleanSearchInput): GeneratedBooleanQuery {
  const titles = cleanTerms([
    ...(input.jobTitle ? [input.jobTitle] : []),
    ...(input.alternativeTitles ?? []),
  ]);
  const required = cleanTerms(input.requiredSkills);
  const preferred = cleanTerms(input.preferredSkills);
  const technologies = cleanTerms(input.technologies);
  const excluded = cleanTerms(input.excludedTerms);
  const locationTerms = input.location?.trim() ? cleanTerms([input.location]) : [];

  const clauses: string[] = [];
  if (titles.length > 0) clauses.push(formatOrGroup(titles));
  for (const reqSkill of required) {
    clauses.push(formatTerm(reqSkill));
  }
  if (technologies.length > 0) {
    clauses.push(formatOrGroup(technologies));
  }
  if (clauses.length === 0 && preferred.length > 0) {
    clauses.push(formatOrGroup(preferred));
  }
  if (locationTerms.length > 0) {
    clauses.push(formatTerm(locationTerms[0]!));
  }

  let query = clauses.join("\nAND ");
  if (excluded.length > 0) {
    const notClause = excluded.map((t) => `NOT ${formatTerm(t)}`).join(" ");
    query = query ? `${query}\n${notClause}` : notClause;
  }

  return {
    query,
    originalRequirement: input.originalRequirement?.trim() || null,
    metadata: {
      minExperienceYears: input.minExperienceYears ?? null,
      maxExperienceYears: input.maxExperienceYears ?? null,
      location: input.location?.trim() || null,
      employmentPreferences: cleanTerms(input.employmentPreferences).map((p) => p.toUpperCase()),
      preferredSkillsNote: preferred,
    },
  };
}

export type BooleanToken =
  | { type: "LPAREN" }
  | { type: "RPAREN" }
  | { type: "AND" }
  | { type: "OR" }
  | { type: "NOT" }
  | { type: "TERM"; value: string; exact: boolean };

export type BooleanAstNode =
  | { type: "TERM"; value: string; exact: boolean }
  | { type: "NOT"; operand: BooleanAstNode }
  | { type: "AND"; left: BooleanAstNode; right: BooleanAstNode }
  | { type: "OR"; left: BooleanAstNode; right: BooleanAstNode };

export interface BooleanValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  ast?: BooleanAstNode;
  tokens: BooleanToken[];
}

export const MAX_PAREN_DEPTH = 12;

export function tokenizeBooleanQuery(rawQuery: string): {
  tokens: BooleanToken[];
  errors: string[];
  warnings: string[];
} {
  const tokens: BooleanToken[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const input = rawQuery.trim();

  if (!input) {
    return { tokens, errors: ["Boolean query cannot be empty."], warnings };
  }
  if (input.length > 2000) {
    return {
      tokens,
      errors: ["Boolean query exceeds maximum length of 2,000 characters."],
      warnings,
    };
  }

  // Flag suspicious SQL/shell-like patterns strictly as warnings; parser always treats text as literal data.
  if (/;|--|\/\*|\*\//.test(input)) {
    warnings.push(
      "SQL/comment punctuation detected; it will be treated strictly as literal search text.",
    );
  }

  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "LPAREN" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "RPAREN" });
      i += 1;
      continue;
    }
    if (ch === '"') {
      i += 1;
      let phrase = "";
      let closed = false;
      while (i < input.length) {
        if (input[i] === '"') {
          closed = true;
          i += 1;
          break;
        }
        phrase += input[i]!;
        i += 1;
      }
      if (!closed) {
        errors.push('Unclosed double quote (") detected.');
        break;
      }
      if (!phrase.trim()) {
        errors.push("Empty quoted phrase is not allowed.");
        continue;
      }
      tokens.push({ type: "TERM", value: phrase.trim(), exact: true });
      continue;
    }

    let word = "";
    while (i < input.length && !/[\s()"]/.test(input[i]!)) {
      word += input[i]!;
      i += 1;
    }
    const upper = word.toUpperCase();
    if (upper === "AND") {
      if (word !== "AND") {
        warnings.push(`Operator "${word}" normalized to uppercase AND.`);
      }
      tokens.push({ type: "AND" });
    } else if (upper === "OR") {
      if (word !== "OR") {
        warnings.push(`Operator "${word}" normalized to uppercase OR.`);
      }
      tokens.push({ type: "OR" });
    } else if (upper === "NOT") {
      if (word !== "NOT") {
        warnings.push(`Operator "${word}" normalized to uppercase NOT.`);
      }
      tokens.push({ type: "NOT" });
    } else {
      tokens.push({ type: "TERM", value: word, exact: false });
    }
  }

  return { tokens, errors, warnings };
}

/**
 * Validates syntax using recursive-descent grammar:
 *   expr     := or_expr
 *   or_expr  := and_expr ( OR and_expr )*
 *   and_expr := not_expr ( (AND)? not_expr )*   // implicit AND between adjacent terms / NOT
 *   not_expr := NOT not_expr | primary
 *   primary  := TERM | '(' expr ')'
 */
export function validateBooleanQuery(rawQuery: string): BooleanValidationResult {
  const { tokens, errors, warnings } = tokenizeBooleanQuery(rawQuery);
  if (errors.length > 0) {
    return { valid: false, errors, warnings, tokens };
  }
  if (tokens.length === 0) {
    return { valid: false, errors: ["Boolean query cannot be empty."], warnings, tokens };
  }

  let pos = 0;
  let parenDepth = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseOr(): BooleanAstNode | null {
    let left = parseAnd();
    if (!left) return null;
    while (peek()?.type === "OR") {
      consume();
      if (!peek() || peek()?.type === "RPAREN") {
        errors.push("Trailing OR operator without a following term.");
        return null;
      }
      const right = parseAnd();
      if (!right) return null;
      left = { type: "OR", left, right };
    }
    return left;
  }

  function parseAnd(): BooleanAstNode | null {
    let left = parseNot();
    if (!left) return null;
    while (pos < tokens.length) {
      const next = peek();
      if (!next || next.type === "OR" || next.type === "RPAREN") break;
      if (next.type === "AND") {
        consume();
        if (
          !peek() ||
          peek()?.type === "RPAREN" ||
          peek()?.type === "AND" ||
          peek()?.type === "OR"
        ) {
          errors.push("Invalid AND operator placement.");
          return null;
        }
      } else if (next.type === "TERM" || next.type === "LPAREN") {
        warnings.push("Adjacent terms without explicit operator treated as implicit AND.");
      }
      const right = parseNot();
      if (!right) return null;
      left = { type: "AND", left, right };
    }
    return left;
  }

  function parseNot(): BooleanAstNode | null {
    const next = peek();
    if (!next) {
      errors.push("Unexpected end of Boolean query.");
      return null;
    }
    if (next.type === "NOT") {
      consume();
      if (!peek() || peek()?.type === "RPAREN" || peek()?.type === "AND" || peek()?.type === "OR") {
        errors.push("NOT operator must be followed by a term or parenthesized group.");
        return null;
      }
      const operand = parseNot();
      if (!operand) return null;
      return { type: "NOT", operand };
    }
    return parsePrimary();
  }

  function parsePrimary(): BooleanAstNode | null {
    const next = peek();
    if (!next) {
      errors.push("Unexpected end of Boolean query.");
      return null;
    }
    if (next.type === "TERM") {
      consume();
      return { type: "TERM", value: next.value, exact: next.exact };
    }
    if (next.type === "LPAREN") {
      consume();
      parenDepth += 1;
      if (parenDepth > MAX_PAREN_DEPTH) {
        errors.push(`Maximum parenthesis nesting depth (${MAX_PAREN_DEPTH}) exceeded.`);
        return null;
      }
      if (peek()?.type === "RPAREN") {
        errors.push("Empty parentheses () are not allowed.");
        return null;
      }
      const expr = parseOr();
      if (!expr) return null;
      if (peek()?.type !== "RPAREN") {
        errors.push("Unbalanced parentheses: missing closing ')'.");
        return null;
      }
      consume();
      parenDepth -= 1;
      return expr;
    }
    if (next.type === "RPAREN") {
      errors.push("Unbalanced parentheses: unexpected ')'.");
      return null;
    }
    errors.push(`Unexpected operator ${next.type} at this position.`);
    return null;
  }

  const ast = parseOr();
  if (pos < tokens.length && errors.length === 0) {
    const leftover = tokens[pos]!;
    if (leftover.type === "RPAREN") {
      errors.push("Unbalanced parentheses: unexpected ')'.");
    } else {
      errors.push(`Unexpected token "${leftover.type}" after expression.`);
    }
  }

  if (errors.length > 0 || !ast) {
    return { valid: false, errors, warnings, tokens };
  }

  return { valid: true, errors: [], warnings, ast, tokens };
}

/** Safe in-memory AST evaluator for previews and tests. */
export function evaluateBooleanAst(node: BooleanAstNode, searchableText: string): boolean {
  const haystack = searchableText.toLowerCase();
  switch (node.type) {
    case "TERM": {
      const needle = node.value.toLowerCase();
      return haystack.includes(needle);
    }
    case "NOT":
      return !evaluateBooleanAst(node.operand, haystack);
    case "AND":
      return evaluateBooleanAst(node.left, haystack) && evaluateBooleanAst(node.right, haystack);
    case "OR":
      return evaluateBooleanAst(node.left, haystack) || evaluateBooleanAst(node.right, haystack);
  }
}

/** Extracts positive search terms (excluding NOT subtrees) for UI highlighting/fallback. */
export function extractPositiveTerms(node: BooleanAstNode): string[] {
  const out = new Set<string>();
  function visit(n: BooleanAstNode, negated: boolean) {
    if (n.type === "NOT") {
      visit(n.operand, !negated);
      return;
    }
    if (n.type === "TERM") {
      if (!negated) out.add(n.value);
      return;
    }
    visit(n.left, negated);
    visit(n.right, negated);
  }
  visit(node, false);
  return Array.from(out);
}
