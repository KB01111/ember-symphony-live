export class WorkflowError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = "WorkflowError";
        this.code = code;
    }
}
export class TrackerError extends Error {
    code;
    status;
    constructor(code, message, status) {
        super(message);
        this.name = "TrackerError";
        this.code = code;
        if (status !== undefined) {
            this.status = status;
        }
    }
    /** Alias for `code`, matching the portable category terminology in SPEC §11.4. */
    get category() {
        return this.code;
    }
}
//# sourceMappingURL=errors.js.map