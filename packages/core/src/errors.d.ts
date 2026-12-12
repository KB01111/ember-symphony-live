export type WorkflowErrorCode = "missing_workflow_file" | "workflow_parse_error" | "workflow_front_matter_not_a_map" | "template_parse_error" | "template_render_error" | "invalid_config";
export declare class WorkflowError extends Error {
    readonly code: WorkflowErrorCode;
    constructor(code: WorkflowErrorCode, message: string);
}
export type TrackerErrorCode = "unsupported_tracker_kind" | "invalid_tracker_config" | "missing_tracker_secret" | "tracker_request" | "tracker_status" | "tracker_response" | "tracker_pagination" | "tracker_rate_limited";
export declare class TrackerError extends Error {
    readonly code: TrackerErrorCode;
    readonly status?: number;
    constructor(code: TrackerErrorCode, message: string, status?: number);
    /** Alias for `code`, matching the portable category terminology in SPEC §11.4. */
    get category(): TrackerErrorCode;
}
