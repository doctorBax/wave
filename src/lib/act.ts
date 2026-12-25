import type { ActionResult, InvokeType } from '../../shared/types';

export type ActOptions = { toastError?: boolean; toastSuccess?: boolean };

export type ActFn = (type: InvokeType, payload?: unknown, opts?: ActOptions) => Promise<ActionResult>;
