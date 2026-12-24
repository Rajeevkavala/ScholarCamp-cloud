// Original offline exercises. The order within a role is the tie-break for time.
export const catalog = "SC-STUDY-1";

function topic(name: string, why: string, practice: string, build: string, extend: string) {
  return { name, why, practice, build, extend };
}

export const topics = {
  java: topic("Java", "Collections help organize records and handle duplicates.",
    "Trace a list of four book IDs through a Java frequency map. Predict the counts.",
    "Write a Java method that returns the most borrowed book from those IDs.",
    "Handle ties and an empty list. Explain your tie rule and check three examples."),
  sql: topic("SQL", "Joins connect records while preserving meaningful totals.",
    "Sketch two tables of books and loans. Predict the rows of a left join.",
    "Write a query counting loans per book, including books with no loans.",
    "Add a date range and verify that books with no matching loans still appear."),
  junit: topic("JUnit", "Repeatable tests expose regressions in Java code.",
    "List three boundary cases for a function that rounds a late fee.",
    "Write JUnit tests for the fee function with exact expected amounts.",
    "Turn the cases into a parameterized test and add a zero-day example."),
  js: topic("JavaScript", "Small transformations keep interfaces consistent.",
    "Predict which items remain after filtering five sample course records.",
    "Write a JavaScript function that returns available courses sorted by title.",
    "Handle missing titles without mutating the input. Verify with three examples."),
  html: topic("HTML", "Semantic controls give forms a usable reading order.",
    "Sketch a course filter with a heading, labels and a group of related choices.",
    "Write a local HTML form with native labelled inputs and a fieldset.",
    "Add a linked help message and check the entire tab order without a mouse."),
  css: topic("CSS", "Responsive layout keeps long content readable.",
    "Calculate the available card width in a 360-pixel viewport with two gutters.",
    "Style a flexible list of three course cards in a local HTML file.",
    "Try long words and larger text. Fix overflow and record the rule that helped."),
  api: topic("REST", "Clear request contracts make client and server behavior predictable.",
    "Sketch sample JSON for a local catalogue and define a missing-item response.",
    "Write a pure function mapping sample item IDs to status and body pairs.",
    "Add pagination on paper and test empty and out-of-range pages."),
  testing: topic("Testing", "Test cases clarify expected behavior at boundaries.",
    "List input partitions for a function that limits the size of a study group.",
    "Write assertions for empty, full and overfull sample groups.",
    "Add a duplicate member case and explain which earlier test would miss it."),
  algorithms: topic("Algorithms", "Choice of data structure affects runtime and memory.",
    "Trace a two-pointer search on six sorted numbers with a target sum.",
    "Implement pair search and show the pointer changes for a successful example.",
    "Compare with nested loops on paper. Include repeated numbers and no solution."),
  git: topic("Git", "A small change history helps explain and review decisions.",
    "Draw a three-commit history for a fictional course guide.",
    "Write two sample diffs and commit messages for separate changes to the guide.",
    "Sketch a merge where both edits change one title. Explain a resolution."),
  python: topic("Python", "Reusable functions make data transformations easier to check.",
    "Trace a loop over sample readings that include a zero and a missing value.",
    "Write a Python function returning the mean of known readings.",
    "Test all-missing, mixed and repeated values and explain the output types."),
  stats: topic("Statistics", "Summary measures can hide unusual observations.",
    "Calculate the mean and median of five fictional wait times.",
    "Make a small table comparing both measures before and after a large outlier.",
    "Explain which measure to report and how a missing time would affect the sample."),
  ml: topic("Machine learning", "Separate evaluation data helps reveal overfitting.",
    "Split twelve fictional temperature readings into earlier and later groups.",
    "On paper, predict each later reading with the previous one and compute absolute errors.",
    "Compare against a constant guess derived only from earlier readings. Explain the limitations."),
  charts: topic("Data visualization", "A suitable chart communicates comparisons clearly.",
    "Choose axes and units for counts of library visits by weekday.",
    "Draw a labelled bar chart with a zero baseline and a missing observation.",
    "Write a text alternative and check that missing and zero days remain distinct."),
  etl: topic("ETL", "Stable transformations make repeated data loads consistent.",
    "Define a schema for five fictional readings with IDs, dates and quantities.",
    "Write pseudocode to validate, transform and load only well-formed readings.",
    "Replay the sample with one corrected reading and verify no duplicate rows appear."),
  linux: topic("Linux", "Process and storage basics help explain service behavior.",
    "Draw a directory tree for a fictional local service, its logs and configuration.",
    "Map sample process IDs to log files and estimate daily storage use.",
    "Compare two rotation schedules on paper and calculate retained space."),
  networks: topic("Networking", "Understanding data paths helps isolate service delays.",
    "Draw a fictional request path from a local client through a cache to a service.",
    "Assign sample durations to each step and calculate total latency.",
    "Compare a cache hit and a miss and label which steps change."),
  docker: topic("Docker", "A repeatable runtime makes local environments easier to compare.",
    "List the files needed to package a fictional static catalogue.",
    "Draft a Dockerfile on paper using a fictional local base and only catalogue assets.",
    "Draw the resulting layers and explain which would change after an asset edit."),
  ci: topic("CI/CD", "Ordered checks catch failures before later work runs.",
    "List local syntax, unit and packaging checks for a sample utility.",
    "Sketch a pipeline that stops on a failed test and keeps the test report.",
    "Trace a success and a failure and identify steps that can safely run in parallel."),
};

export type Skill = keyof typeof topics;
function role(title: string, ...skills: [Skill, Skill, Skill]) {
  return { title, skills };
}

export const roles = {
  java: role("Java", "java", "sql", "junit"),
  fullstack: role("Full-stack", "js", "api", "sql"),
  frontend: role("Frontend", "html", "css", "js"),
  backend: role("Backend", "api", "sql", "testing"),
  sde: role("SDE", "algorithms", "git", "testing"),
  ml: role("AI/ML", "python", "stats", "ml"),
  analyst: role("Data analyst", "sql", "stats", "charts"),
  engineer: role("Data engineer", "sql", "python", "etl"),
  cloud: role("Cloud", "linux", "networks", "docker"),
  devops: role("DevOps", "git", "docker", "ci"),
};
export type Role = keyof typeof roles;

export function lessons(skill: Skill) {
  const item = topics[skill];
  return [
    { step: "Practice", level: "Foundation", minutes: 20, objective: item.practice },
    { step: "Build", level: "Guided", minutes: 25, objective: item.build },
    { step: "Review", level: "Recall", minutes: 15,
      objective: `Recreate your ${item.name} build from memory. Compare it with the original and explain one difference.` },
    { step: "Extend", level: "Applied", minutes: 30, objective: item.extend },
  ].map(unit => ({ ...unit, skill, id: `${catalog}/${skill}/${unit.step}` }));
}
export type Lesson = ReturnType<typeof lessons>[number];
