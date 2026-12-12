export interface WorkflowDefinition {
    config: Record<string, unknown>;
    promptTemplate: string;
}
export declare function parseWorkflow(content: string): WorkflowDefinition;
export declare function loadWorkflowFile(path: string): Promise<WorkflowDefinition>;
