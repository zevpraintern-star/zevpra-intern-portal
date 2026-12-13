import { Alert } from "@/components/ui/alert";

/**
 * One-shot confirmation shown after an action redirects (the form that triggered it is
 * often gone by then). Only keys from this fixed map render; arbitrary text in the URL
 * is ignored, so the parameter cannot be used to inject content.
 */
const MESSAGES: Record<string, string> = {
  applied: "Application submitted. We'll let you know as soon as it is reviewed.",
  task_submitted: "Submitted. A reviewer will look at it soon.",
  project_selected: "Project selected. Build it in your own GitHub repository, then submit the link.",
  project_submitted: "Project submitted for verification.",
  application_reviewed: "Decision recorded and the student was notified.",
  task_reviewed: "Review saved and the student was notified.",
  project_approved: "Project verified. Certificate eligibility requires an overall score above 85%.",
  project_reviewed: "Review saved and the student was notified.",
  certificate_released: "Certificate released. The student was notified by email and in the portal.",
  certificate_release_queued: "Certificate release is queued. The student will be notified when it is ready.",
  certificate_regenerated: "The certificate PDF was updated with the latest design.",
  certificate_revoked: "Certificate revoked. Its verification page now shows it as revoked.",
  ambassador_reviewed: "Ambassador application decision recorded and the student was notified.",
  ambassador_completed: "Ambassador programme completed and certificate of appreciation issued.",
  ambassador_direct: "The student was appointed directly and received the offer letter and terms PDF by email.",
  ambassador_removed: "The ambassador programme and referral records were permanently removed. The student account and internship records were kept.",
};

export function Flash({ flash }: { flash?: string }) {
  const message = flash ? MESSAGES[flash] : undefined;
  if (!message) return null;
  return <Alert variant="success" className="mb-6">{message}</Alert>;
}
