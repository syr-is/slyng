import type { CommandOption, ComponentRow, Form, ValueOption } from '@slyng/types';
import { describe, expect, it } from 'vitest';
import { clickProblem, formProblem, optionsOf, optionsProblem } from './validate';

const option = (parts: Partial<ValueOption>): ValueOption => ({
	name: 'x',
	description: 'x',
	type: 'string',
	required: false,
	autocomplete: false,
	choices: [],
	...parts
});

describe('options', () => {
	const options = [
		option({ name: 'text', required: true, min: 2, max: 5 }),
		option({ name: 'count', type: 'integer', min: 1, max: 10 }),
		option({ name: 'size', choices: [{ name: 'Small', value: 's' }] }),
		option({ name: 'loud', type: 'boolean' })
	];
	const check = (values: Record<string, string | number | boolean>) =>
		optionsProblem(
			options,
			Object.entries(values).map(([name, value]) => ({ name, value }))
		);

	it.each([
		[{ text: 'abc' }, null],
		[{ text: 'abc', count: 10, size: 's', loud: false }, null],
		[{}, 'text is required'],
		[{ text: 'a' }, 'text needs at least 2 characters'],
		[{ text: 'abcdef' }, 'text can have at most 5 characters'],
		[{ text: 7 }, 'text is not a valid string'],
		[{ text: 'abc', count: 0 }, 'count has to be at least 1'],
		[{ text: 'abc', count: 11 }, 'count can be at most 10'],
		[{ text: 'abc', count: 1.5 }, 'count is not a valid integer'],
		[{ text: 'abc', count: '3' }, 'count is not a valid integer'],
		[{ text: 'abc', size: 'l' }, 'size is not one of the choices'],
		[{ text: 'abc', loud: 'yes' }, 'loud is not a valid boolean'],
		[{ text: 'abc', other: 1 }, 'There is no option called other']
	])('%j → %s', (values, problem) => expect(check(values as never)).toBe(problem));

	it('takes each option once', () => {
		const twice = [
			{ name: 'text', value: 'abc' },
			{ name: 'text', value: 'abd' }
		];
		expect(optionsProblem(options, twice)).toBe('text is there twice');
	});

	it('wants a subcommand exactly when there are some', () => {
		const sub = { type: 'subcommand', name: 'add', description: 'x', options } as CommandOption;
		expect(optionsOf([sub], 'add')).toBe(options);
		expect(optionsOf([sub], 'drop')).toBeNull();
		expect(optionsOf([sub])).toBeNull();
		expect(optionsOf(options)).toEqual(options);
		expect(optionsOf(options, 'add')).toBeNull();
	});
});

describe('clicks', () => {
	const rows = [
		{
			components: [
				{ type: 'button', custom_id: 'go', label: 'Go' },
				{ type: 'button', custom_id: 'off', label: 'Off', disabled: true },
				{ type: 'button', custom_id: undefined, url: 'https://a.b', label: 'Link' }
			]
		},
		{
			components: [
				{
					type: 'select',
					custom_id: 'pick',
					options: ['a', 'b', 'c'].map((value) => ({ label: value, value })),
					min_values: 1,
					max_values: 2
				}
			]
		}
	] as unknown as ComponentRow[];

	it.each([
		['go', [], null],
		['go', ['a'], 'A button has no values'],
		['off', [], 'This is switched off'],
		['gone', [], 'This is no longer there'],
		['pick', ['a', 'b'], null],
		['pick', [], 'Pick at least 1'],
		['pick', ['a', 'b', 'c'], 'Pick at most 2'],
		['pick', ['a', 'a'], 'Each option can only be picked once'],
		['pick', ['z'], 'That option is not in this menu']
	])('%s %j → %s', (id, values, problem) => expect(clickProblem(rows, id, values)).toBe(problem));

	it('finds nothing on a message without any', () => {
		expect(clickProblem(undefined, 'go', [])).toBe('This is no longer there');
	});
});

describe('forms', () => {
	const form = {
		custom_id: 'f',
		title: 'F',
		fields: [
			{ custom_id: 'why', label: 'Why', required: true, min_length: 2, max_length: 4 },
			{ custom_id: 'more', label: 'More', required: false, min_length: 2 }
		]
	} as unknown as Form;

	it.each([
		[{ why: 'yes' }, null],
		[{ why: 'yes', more: '' }, null],
		[{ why: '  ' }, 'Fill in Why'],
		[{ why: 'a' }, 'Why needs at least 2 characters'],
		[{ why: 'abcde' }, 'Why can have at most 4 characters'],
		[{ why: 'yes', hidden: 'x' }, 'That field is not in this form']
	])('%j → %s', (fields, problem) =>
		expect(formProblem(form, fields as Record<string, string>)).toBe(problem)
	);
});
