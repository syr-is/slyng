/** A Map with the array methods you miss on one. */
export class Collection<K, V> extends Map<K, V> {
	first(): V | undefined {
		return this.values().next().value;
	}
	find(test: (value: V, key: K) => boolean): V | undefined {
		for (const [key, value] of this) if (test(value, key)) return value;
		return undefined;
	}
	filter(test: (value: V, key: K) => boolean): Collection<K, V> {
		return new Collection([...this].filter(([key, value]) => test(value, key)));
	}
	map<T>(change: (value: V, key: K) => T): T[] {
		return Array.from(this, ([key, value]) => change(value, key));
	}
	some(test: (value: V, key: K) => boolean): boolean {
		return this.find(test) !== undefined;
	}
	toArray(): V[] {
		return [...this.values()];
	}
}
