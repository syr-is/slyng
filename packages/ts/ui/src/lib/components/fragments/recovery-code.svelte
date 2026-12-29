<script lang="ts">
	import SaveCodes from './save-codes.svelte';

	const { code, onDone }: { code: string; onDone: () => void } = $props();
</script>

<SaveCodes
	title="Save your recovery code"
	codes={[code]}
	filename="slyng-recovery-code.txt"
	{onDone}
>
	If you forget your password, this code is the only way back into your account. Nobody else can
	reset it for you, including whoever runs this server. It won't be shown again.
</SaveCodes>
