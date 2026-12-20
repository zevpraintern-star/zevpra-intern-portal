import { mkdirSync, writeFileSync } from "node:fs";

import { DOMAIN_CONTENT, buildTracks, validateCatalogue } from "../prisma/internship-content.js";

validateCatalogue();

const lines: string[] = [
  "# Zevpra Intern — Internship Content Catalogue",
  "",
  "> Generated from `prisma/internship-content.ts`. This is the review copy used by the idempotent seed script.",
  "",
  "## Progress tracker",
  "",
  `- Domains completed: ${Object.keys(DOMAIN_CONTENT).length}/47`,
  `- Internship tracks completed: ${Object.keys(DOMAIN_CONTENT).length * 5}/235`,
  `- Tasks completed: ${Object.keys(DOMAIN_CONTENT).length * 5 * 3}/705`,
  `- Final projects completed: ${Object.keys(DOMAIN_CONTENT).length * 5}/235`,
  "- Existing records: preserved by program/task/project slugs and upsert logic; no deletes or migrations are used.",
  "",
  "## Schema mapping",
  "",
  "The existing Prisma schema has no separate fields for scenarios, objectives, evidence, acceptance criteria, rubrics or resources. The seed maps them as follows:",
  "",
  "| Catalogue content | Existing field |",
  "|---|---|",
  "| Overview, scenario and problem statement | `InternshipProgram.description`, `Task.description`, `Project.description` |",
  "| Requirements, steps, deliverables, evidence, acceptance, rubric and resources | `Task.instructions` |",
  "| Project requirements, GitHub/README/demo/documentation requirements | `Project.requirements` |",
  "| Skills and tools | `InternshipProgram.skills`, `Project.skills` |",
  "| Difficulty, duration and task order | Existing difficulty, duration and sort fields |",
  "",
];

for (const domain of Object.values(DOMAIN_CONTENT)) {
  lines.push(`## ${domain.slug}`);
  lines.push("");
  lines.push(`**Scenario:** ${domain.scenario}`);
  lines.push(`**Focus:** ${domain.focus}`);
  lines.push(`**Skills:** ${domain.skills.join(", ")}`);
  lines.push(`**Tools:** ${domain.tools.join(", ")}`);
  lines.push(`**Prerequisites:** ${domain.prerequisites.join("; ")}`);
  lines.push(`**Resources:** ${domain.resources.map((resource) => `[${resource}](${resource})`).join("; ")}`);
  lines.push("");

  for (const track of buildTracks(domain, domain.slug)) {
    lines.push(`### ${track.label}`);
    lines.push("");
    lines.push(`- Difficulty: ${track.difficulty}`);
    lines.push(`- Duration: ${track.weeks} weeks`);
    lines.push(`- Overview: ${track.description}`);
    lines.push(`- Skills: ${track.skills.join(", ")}`);
    lines.push(`- Prerequisites: ${track.prerequisites.join("; ")}`);
    lines.push(`- Outcomes: ${track.learningOutcomes.join("; ")}`);
    lines.push("");

    track.tasks.forEach((task, index) => {
      lines.push(`#### Task ${index + 1}: ${task.title}`);
      lines.push("");
      lines.push(`- Short description: ${task.description}`);
      lines.push(`- Submission: ${task.submissionType}${task.requiresLiveUrl ? " plus HTTPS live URL" : " plus public GitHub repository"}`);
      lines.push("");
      lines.push(task.instructions);
      lines.push("");
    });

    lines.push(`#### Final project: ${track.project.title}`);
    lines.push("");
    lines.push(track.project.description);
    lines.push("");
    lines.push("**Requirements:**");
    for (const requirement of track.project.requirements) lines.push(`- ${requirement}`);
    lines.push("");
    lines.push("**Project evaluation rubric (100):** functional completeness 25; technical implementation 20; problem-solving and innovation 15; testing and reliability 15; documentation 10; demo and presentation 10; code/engineering practice 5. Excellent work is complete, reproducible, well-tested and explicit about limitations; satisfactory work meets the core requirements with minor gaps; insufficient work lacks a working result, evidence or professional documentation.");
    lines.push("");
  }
}

mkdirSync("docs", { recursive: true });
writeFileSync("docs/INTERNSHIP_CONTENT_CATALOGUE.md", `${lines.join("\n")}\n`, "utf8");
console.info(`Generated docs/INTERNSHIP_CONTENT_CATALOGUE.md for ${Object.keys(DOMAIN_CONTENT).length} domains.`);
