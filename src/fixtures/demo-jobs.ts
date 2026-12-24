import { utcDay } from "../modules/jobs/discovery.ts";
import type { Listing } from "../modules/jobs/job.ts";

// Freeze dates on first use so an example can expire while it is saved.
export function demoJobs(start: number) {
  const date = (days: number) => utcDay(start + days * 86400000);
  function example(id: string, title: string, employer: string, description: string, facts: Partial<Listing>) {
    const listing: Listing = {
      title, employer, description, sourceUrl: `https://example.invalid/openings/${id}`, postingId: id,
      location: "", workMode: "", fresher: "", internship: "", experience: "", gradYear: "",
      graduation: "", salary: "", period: "", currency: "", postedOn: "", deadline: "",
      requiredSkills: "", preferredSkills: "", ...facts,
    };
    return { id: "demo-" + id, listing };
  }
  const campus = {
    requiredSkills: "Java, SQL", fresher: "Yes", internship: "No", experience: "0",
    graduation: "B.Tech graduates in 2027", gradYear: "2027",
  };
  return [
    example("01", "Java graduate engineer", "Riverbend Labs",
      "Build a library catalogue service and write integration tests with a mentor.", {
        ...campus, location: "Hyderabad", workMode: "Hybrid", preferredSkills: "JUnit",
        salary: "600000", currency: "INR", period: "Annual", postedOn: date(-2), deadline: date(30),
      }),
    example("02", "Java platform trainee", "Cedar Workshop",
      "Maintain a booking service and review database changes with the platform team.", {
        ...campus, location: "Pune", workMode: "Remote", postedOn: date(-8), deadline: date(20),
      }),
    example("03", "Web development intern", "Sprout Studio",
      "Build accessible pages for a student events calendar.", {
        location: "Hyderabad", workMode: "On-site", fresher: "Yes", internship: "Yes",
        requiredSkills: "JavaScript, HTML, CSS", graduation: "Students graduating in 2027", gradYear: "2027",
        salary: "20000", currency: "INR", period: "Monthly", postedOn: date(0), deadline: date(14),
      }),
    example("04", "Backend engineer", "Riverbend Labs",
      "Work on pricing tools for a synthetic inventory system.", {
        location: "Mumbai", workMode: "Remote", requiredSkills: "Java, Spring", fresher: "No",
        internship: "No", experience: "2", salary: "850000", currency: "INR", period: "Annual",
        postedOn: date(-14), deadline: date(45),
      }),
    example("05", "Data operations associate", "Juniper Works",
      "Review catalogue imports for missing records and prepare weekly summaries.", {
        location: "Chennai", requiredSkills: "SQL", preferredSkills: "Python", workMode: "Hybrid",
      }),
    example("06", "Design research intern", "Clay Garden",
      "Organize findings from a sample usability study.", {
        workMode: "Remote", internship: "Yes", requiredSkills: "Figma",
        salary: "18", currency: "USD", period: "Hourly", postedOn: date(-4), deadline: date(18),
      }),
    example("07", "Archived testing trainee", "Orchard Tools",
      "Review past releases of a sample timetable application.", {
        location: "Delhi", requiredSkills: "Python", postedOn: date(-35), deadline: date(-1),
      }),
  ];
}
