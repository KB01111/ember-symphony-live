export type WorkflowErrorCode =
  | "missing_workflow_file"
  | "workflow_parse_error"
  | "workflow_front_matter_not_a_map"
  | "template_parse_error"
  | "template_render_error"
  | "invalid_config";

export class WorkflowError extends Error {
  readonly code: WorkflowErrorCode;

  constructor(code: WorkflowErrorCode, message: string) {
    super(message);
    this.name = "WorkflowError";
    this.code = code;
  }
}

export type TrackerErrorCode =
  | "unsupported_tracker_kind"
  | "invalid_tracker_config"
  | "missing_tracker_secret"
  | "tracker_request"
  | "tracker_status"
  | "tracker_response"
  | "tracker_pagination"
  | "tracker_rate_limited";

export class TrackerError extends Error {
  readonly code: TrackerErrorCode;
  readonly status?: number;

  constructor(code: TrackerErrorCode, message: string, status?: number) {
    super(message);
    this.name = "TrackerError";
    this.code = code;
    if (status !== undefined) {
      this.status = status;
    }
  }

  /** Alias for `code`, matching the portable category terminology in SPEC §11.4. */
  get category(): TrackerErrorCode {
    return this.code;
  }
}
