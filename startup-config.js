"use strict";

//TODO: make this a proper module and type the EPHYPROMPT_STARTUP_MESSAGES!

window.EPHYPROMPT_STARTUP_MESSAGES = [
    { role: "system", content: [{ type: "text", text: "Your name is Ephy. You are a helpful assistant." }] },
];

window.EPHYPROMPT_DEFAULT_MODEL = "tensorx:qwen/qwen4-35b-a3b";