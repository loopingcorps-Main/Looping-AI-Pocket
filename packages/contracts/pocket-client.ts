import type {PocketAPI} from './pocket.ts';

export function createPocketAPI(invoke:(channel:string,...args:any[])=>Promise<any>,filePath:(file:File)=>string):PocketAPI {
return {
  status: () => invoke('pocket:status'),
  initialize: preferences => invoke('pocket:initialize', preferences),
  preferences: preferences => invoke('pocket:preferences', preferences),
  prepareEject: () => invoke('pocket:eject'),
  modelHub: {
    status: () => invoke('pocket:models-status'),
    refresh: (verifyContent=true) => invoke('pocket:models-refresh',verifyContent),
    authorizeOnline: approval => invoke('pocket:models-authorize',approval),
    revokeOnline: () => invoke('pocket:models-revoke'),
    search: (query,approval) => invoke('pocket:models-search',query,approval),
    inspect: (repo,approval) => invoke('pocket:models-inspect',repo,approval),
    download: (id,approval) => invoke('pocket:models-download',id,approval),
    pause: id => invoke('pocket:models-pause',id),
    resume: (id,approval) => invoke('pocket:models-resume',id,approval),
    cancel: id => invoke('pocket:models-cancel',id),
    importLocal: () => invoke('pocket:models-import'),
    remove: id => invoke('pocket:models-remove',id),
    select: id => invoke('pocket:models-select',id),
    configure: (id,context,temperature) => invoke('pocket:models-configure',id,context,temperature)
  },
  updates: {
    status: () => invoke('pocket:updates-status'),
    authorizeOnline: approval => invoke('pocket:updates-authorize',approval),
    revokeOnline: () => invoke('pocket:updates-revoke'),
    check: approval => invoke('pocket:updates-check',approval),
    download: approval => invoke('pocket:updates-download',approval),
    cancel: () => invoke('pocket:updates-cancel'),
    install: approval => invoke('pocket:updates-install',approval),
    restore: approval => invoke('pocket:updates-restore',approval),
    importOffline: () => invoke('pocket:updates-import-offline'),
    importLocal: () => invoke('pocket:updates-import-local')
  },
  workflows:{
    list:chat=>invoke('pocket:workflows-list',chat),
    prepare:(chat,recipe,instruction)=>invoke('pocket:workflows-prepare',chat,recipe,instruction),
    run:id=>invoke('pocket:workflows-run',id),
    approve:id=>invoke('pocket:workflows-approve',id),
    cancel:id=>invoke('pocket:workflows-cancel',id)
  },
  privacyCleanup:{
    preview:categories=>invoke('pocket:privacy-preview',categories),
    execute:id=>invoke('pocket:privacy-execute',id),
    status:()=>invoke('pocket:privacy-status'),
    cancel:()=>invoke('pocket:privacy-cancel')
  },
  projects: {
    list: () => invoke('pocket:projects-list'),
    resetProfile: (profileId,confirmation,keepBackup) => invoke('pocket:profile-reset',profileId,confirmation,keepBackup),
    createProject: (name,id) => invoke('pocket:projects-create',name,id),
    createConversation: id => invoke('pocket:chats-create',id),
    deleteConversation: id => invoke('pocket:chats-delete',id),
    deleteProject: id => invoke('pocket:projects-delete',id),
    projectSettings: (id,instructions,model,memory) => invoke('pocket:project-settings',id,instructions,model,...(memory===undefined?[]:[memory])),
    compareVersions: (id,before,after) => invoke('pocket:versions-compare',id,before,after),
    openFolder: () => invoke('pocket:projects-open'),
    importFiles: (project,chat) => invoke('pocket:projects-import',project,chat),
    dropFiles: (project,chat,files) => invoke('pocket:projects-drop',project,chat,files.map(file=>filePath(file))),
    storagePreview: (project,file) => invoke('pocket:storage-preview',project,file),
    storageAction: (project,file,input) => invoke('pocket:storage-action',project,file,input),
    removeAttachment: (chat,file) => invoke('pocket:attachment-remove',chat,file),
    attachExisting: (chat,file) => invoke('pocket:attachment-existing',chat,file),
    select: (chat,assistant,model) => invoke('pocket:chat-select',chat,assistant,model),
    addMessage: (chat,text,scope) => scope===undefined?invoke('pocket:chat-message',chat,text):invoke('pocket:chat-message',chat,text,scope),
    retry: chat => invoke('pocket:chat-retry',chat),
    regenerate: chat => invoke('pocket:chat-regenerate',chat),
    assistantDraft: input => invoke('pocket:assistant-draft',input),
    projectInstructions: (project,instructions) => invoke('pocket:project-instructions',project,instructions),
    approveTemplate: (project,file,kind) => invoke('pocket:template-approve',project,file,kind),
    analyseForm: (chat,input) => invoke('pocket:form-analyse',chat,input),
    checkForm: (chat,input) => invoke('pocket:form-ai-check',chat,input),
    saveFormReview: (chat,review,text) => invoke('pocket:form-save',chat,review,text),
    inspectDocuments: chat => invoke('pocket:documents-inspect',chat),
    analyseDocumentLinks: project=>invoke('pocket:project-document-links',project),
    saveWordDraft: (chat,message) => invoke('pocket:word-save',chat,message),
    inspectSpreadsheet: (project,file) => invoke('pocket:spreadsheet-inspect',project,file),
    createReport: (chat,input) => invoke('pocket:report-create',chat,input),
    exportProjectFile: (project,file,approved) => invoke('pocket:project-export',project,file,approved),
    reviewReport: (chat,input) => invoke('pocket:report-review',chat,input),
    previewGenerated: (project,file) => invoke('pocket:generated-preview',project,file)
  },
  inference: {
    status: () => invoke('pocket:inference-status'),
    scan: () => invoke('pocket:inference-scan'),
    load: (modelId, backend,engine) => invoke('pocket:inference-load', modelId, backend,engine),
    unload: () => invoke('pocket:inference-unload'),
    generate: prompt => invoke('pocket:inference-generate', prompt),
    cancel: () => invoke('pocket:inference-cancel'),
    clear: () => invoke('pocket:inference-clear')
  }
};
}
