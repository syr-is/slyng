import type {
	CommandOption,
	CommandValue,
	ComponentRow,
	Form,
	InteractionMessageBody,
	ValueOption
} from '@slyng/types';

export type Chosen = { name: string; value: CommandValue };

/** The options that go with what was picked, or null when there is no such subcommand. */
export function optionsOf(options: CommandOption[], subcommand?: string): ValueOption[] | null {
	const subs = options.flatMap((o) => (o.type === 'subcommand' ? [o] : []));
	if (!subs.length) {
		return subcommand ? null : options.flatMap((o) => (o.type === 'subcommand' ? [] : [o]));
	}
	return subs.find((s) => s.name === subcommand)?.options ?? null;
}

/** What is wrong with one value, or null. Whether a person or channel exists is not known here. */
export function valueProblem(option: ValueOption, value: CommandValue): string | null {
	const { name, type, min, max, choices } = option;
	const wrong = `${name} is not a valid ${type}`;
	switch (type) {
		case 'boolean':
			if (typeof value !== 'boolean') return wrong;
			break;
		case 'integer':
		case 'number':
			if (typeof value !== 'number' || !Number.isFinite(value)) return wrong;
			if (type === 'integer' && !Number.isSafeInteger(value)) return wrong;
			if (min !== undefined && value < min) return `${name} has to be at least ${min}`;
			if (max !== undefined && value > max) return `${name} can be at most ${max}`;
			break;
		case 'string':
			if (typeof value !== 'string') return wrong;
			if (min !== undefined && value.length < min) {
				return `${name} needs at least ${min} characters`;
			}
			if (max !== undefined && value.length > max) {
				return `${name} can have at most ${max} characters`;
			}
			break;
		default:
			if (typeof value !== 'string' || !value) return wrong;
	}
	if (choices.length && !choices.some((c) => c.value === value)) {
		return `${name} is not one of the choices`;
	}
	return null;
}

export function optionsProblem(options: ValueOption[], chosen: Chosen[]): string | null {
	const known = new Map(options.map((o) => [o.name, o]));
	const given = new Set<string>();
	for (const { name, value } of chosen) {
		const option = known.get(name);
		if (!option) return `There is no option called ${name}`;
		if (given.has(name)) return `${name} is there twice`;
		given.add(name);
		const problem = valueProblem(option, value);
		if (problem) return problem;
	}
	const missing = options.find((o) => o.required && !given.has(o.name));
	return missing ? `${missing.name} is required` : null;
}

/** Whether this is something the message really offers. */
export function clickProblem(
	rows: ComponentRow[] | undefined,
	customId: string,
	values: string[]
): string | null {
	const component = (rows ?? []).flatMap((r) => r.components).find((c) => c.custom_id === customId);
	if (!component) return 'This is no longer there';
	if (component.disabled) return 'This is switched off';
	if (component.type === 'button') return values.length ? 'A button has no values' : null;

	const offered = new Set((component.options ?? []).map((o) => o.value));
	if (new Set(values).size !== values.length) return 'Each option can only be picked once';
	if (!values.every((v) => offered.has(v))) return 'That option is not in this menu';
	const min = component.min_values ?? 1;
	const max = component.max_values ?? 1;
	if (values.length < min) return `Pick at least ${min}`;
	if (values.length > max) return `Pick at most ${max}`;
	return null;
}

export function formProblem(form: Form, fields: Record<string, string>): string | null {
	const known = new Set(form.fields.map((f) => f.custom_id));
	if (!Object.keys(fields).every((id) => known.has(id))) return 'That field is not in this form';
	for (const field of form.fields) {
		const value = fields[field.custom_id] ?? '';
		if (!value.trim()) {
			if (field.required) return `Fill in ${field.label}`;
			continue;
		}
		if (field.min_length !== undefined && value.length < field.min_length) {
			return `${field.label} needs at least ${field.min_length} characters`;
		}
		if (field.max_length !== undefined && value.length > field.max_length) {
			return `${field.label} can have at most ${field.max_length} characters`;
		}
	}
	return null;
}

export const isEmpty = (body: InteractionMessageBody): boolean =>
	!body.content?.trim() && !body.attachments?.length && !body.embeds?.length;
