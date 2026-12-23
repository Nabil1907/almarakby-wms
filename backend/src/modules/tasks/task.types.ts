export interface TaskItem {
  type: string;
  documentId: string;
  docNo: string;
  titleAr: string;
  titleEn: string;
  factoryId: string;
  since: Date;
  /** Only meaningful once a module has prices (Sprint 7+); omit it rather than showing 0. */
  value?: string;
}

/** Each module that has tasks waiting for a user implements this and registers under TASK_PROVIDERS. */
export interface TaskProvider {
  tasksFor(userId: string): Promise<TaskItem[]>;
}

export const TASK_PROVIDERS = Symbol('wms:task-providers');
