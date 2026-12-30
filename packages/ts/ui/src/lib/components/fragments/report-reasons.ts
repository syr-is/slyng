import type { ReportReason } from '@slyng/types';

export const REPORT_REASONS: Record<ReportReason, string> = {
	spam: 'Spam or scam',
	harassment: 'Harassment or bullying',
	hate: 'Hate speech',
	sexual: 'Unwanted sexual content',
	danger: 'Threats or self-harm',
	other: 'Something else'
};
