interface Window {
    EPHYPROMPT_STARTUP_MESSAGES: ChatCompletionMessage[];
    EPHYPROMPT_DEFAULT_MODEL: string;
}
declare const EPHYPROMPT_STARTUP_MESSAGES: any[];
declare const EPHYPROMPT_DEFAULT_MODEL: string;

// TODO: create a type for /v1/chat/completions messages
type SystemMessage = any;
type UserMessage = any;
type AssistantMessage = any;
type ChatCompletionMessage = SystemMessage | UserMessage | AssistantMessage;