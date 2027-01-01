// What src/bin/tables.rs prints, as TypeScript and Python.
const MADE = 'Made from packages/rust/slyng-bot-core by codegen/build.mjs.';
const snake = (name) => name.replace(/(?<!^)([A-Z])/g, '_$1').toLowerCase();
const number = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, '_');

export const tablesTs = ({ limits, permissions, fileTypes }) => `// ${MADE}

${limits.map(({ name, about, value }) => `/** ${about} */\nexport const ${name} = ${number(value)};`).join('\n')}

/** What a file is, by the end of its name. */
export const FILE_TYPES: Record<string, string> = ${JSON.stringify(Object.fromEntries(fileTypes))};

/** The same bits as in Slyng itself. */
export const PermissionFlags = {
${permissions.map(([name, bit]) => `\t${name}: 1n << ${bit}n`).join(',\n')}
} as const;
`;

const dict = (pairs) => pairs.map(([a, b]) => `    "${a}": ${JSON.stringify(b)},`).join('\n');

export const tablesPy = ({ limits, permissions, fileTypes, grantErrors, abilities }) => `# ${MADE}
from enum import IntFlag
from typing import Final, Literal

${limits.map(({ name, about, value }) => `${name}: Final = ${number(value)}\n"""${about.replaceAll('"', "'")}"""`).join('\n')}

FILE_TYPES: Final[dict[str, str]] = {
${dict(fileTypes)}
}
"""What a file is, by the end of its name."""


class Permissions(IntFlag):
    """A set of permissions, with the same bits as in Slyng itself.

    Put some together with \`\`|\`\`. \`\`allows()\`\` also knows that an administrator has every one.
    """

${permissions.map(([name, bit]) => `    ${name} = 1 << ${bit}`).join('\n')}

    def allows(self, *wanted: "Permissions") -> bool:
        """Whether all of these are in it. An administrator has every one."""
        return bool(self & Permissions.ADMINISTRATOR) or all(one in self for one in wanted)

    def allows_any(self, *wanted: "Permissions") -> bool:
        """Whether at least one of these is in it."""
        return bool(self & Permissions.ADMINISTRATOR) or any(self & one for one in wanted)

    def names(self) -> list[str]:
        """The names of the permissions in it."""
        return [flag.name for flag in Permissions if flag in self and flag.name]


Ability = Literal[
${abilities.map(([id]) => `    "${id}",`).join('\n')}
]
"""What a bot can ask for."""

GrantErrorCode = Literal[
${grantErrors.map(([id]) => `    "${id}",`).join('\n')}
]
"""Why something can't be done for a person."""
`;

export const methodsPy = ({ calls }) => `# ${MADE}
from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable
from typing import Final, TypeVar

from google.protobuf.message import Message

from ._proto import bot_pb2 as pb

Answer = TypeVar("Answer", bound=Message)
Sign = Callable[[str, bytes], Awaitable[bytes | None]]
"""Signs a call, given its name and the request as it is sent. Asked each time, as a signature
only works once."""

SIGNED_AS_BOT: Final = frozenset(
    {
${calls
	.filter(({ signed }) => signed?.asBot)
	.map(({ name }) => `        "${name}",`)
	.join('\n')}
    }
)
"""What a bot with a key signs when it acts as itself."""


class Methods(ABC):
    """Every call of the bot API, with what it takes and gives."""

    @abstractmethod
    async def call(
        self, name: str, request: Message, answer: type[Answer], sign: Sign | None = None
    ) -> Answer: ...

${calls
	.map(({ name, request, response }) => {
		const empty = request === 'Empty';
		const takes = empty ? '' : `request: pb.${request}, `;
		const gives = empty ? 'pb.Empty()' : 'request';
		const line = `    async def ${snake(name)}(self, ${takes}sign: Sign | None = None) -> pb.${response}:`;
		const head =
			line.length <= 110
				? line
				: `    async def ${snake(name)}(\n        self, ${takes}sign: Sign | None = None\n    ) -> pb.${response}:`;
		return `${head}\n        return await self.call("${name}", ${gives}, pb.${response}, sign)`;
	})
	.join('\n\n')}
`;

export function eventsPy({ events }) {
	const all = events.map(([, name, types]) => [snake(name), types]);
	const overloads = all.map(
		([name, types]) =>
			`    @overload
    def on(
        self, event: Literal["${name}"], /
    ) -> Callable[[Listener[[${types}]]], Listener[[${types}]]]: ...
    @overload
    def on(
        self, event: Literal["${name}"], listener: Listener[[${types}]], /
    ) -> Listener[[${types}]]: ...`
	);
	const waits = all.map(([name, types]) => {
		const gives = types.includes(', ') ? `tuple[${types}]` : types;
		return `    @overload
    async def wait_for(
        self,
        event: Literal["${name}"],
        *,
        check: Callable[[${types}], bool] | None = None,
        timeout: float | None = None,
    ) -> ${gives}: ...`;
	});
	return `# ${MADE}
# mypy: disable-error-code="performance-limit"
from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Any, Final, Literal, ParamSpec, TypeAlias, overload

if TYPE_CHECKING:
    from .client import Client
    from .events import (
        DeletedCategory,
        DeletedMessage,
        GrantNews,
        PinChange,
        PollChange,
        ReactionChange,
        Reconnecting,
        Resumed,
        Typing,
        UserIdChange,
    )
    from .data import Presence
    from .interactions import AnyInteraction
    from .models import (
        Category,
        Member,
        Message,
        Role,
        Server,
        TextChannel,
        ThreadChannel,
        User,
        VoiceState,
    )

P = ParamSpec("P")
Listener: TypeAlias = Callable[P, Awaitable[object] | object]

EventName = Literal[
${all.map(([name]) => `    "${name}",`).join('\n')}
]
EVENTS: Final[frozenset[str]] = frozenset(
    {
${all.map(([name]) => `        "${name}",`).join('\n')}
    }
)


class TypedEvents(ABC):
    """The events of a client, and what a listener of each one gets."""

${overloads.join('\n')}
    def on(self, event: Any, listener: Any = None, /) -> Any:
        """Calls a function whenever something happens. Also a decorator: \`\`@client.on("ready")\`\`.

        It can be async. If it fails, the event \`\`error\`\` hears of it, or the log without one.
        """
        return self._on(event, listener)

${waits.join('\n')}
    async def wait_for(
        self, event: Any, *, check: Any = None, timeout: float | None = None
    ) -> Any:
        """What the next such event gives, or the next that passes \`\`check\`\`.

        Raises \`\`TimeoutError\`\` after so many seconds, and a \`\`SlyngError\`\` when the client is
        closed.
        """
        return await self._wait_for(event, check, timeout)

    @abstractmethod
    def _on(self, event: str, listener: Callable[..., object] | None) -> object: ...
    @abstractmethod
    async def _wait_for(
        self, event: str, check: Callable[..., bool] | None, timeout: float | None
    ) -> object: ...
`;
}
