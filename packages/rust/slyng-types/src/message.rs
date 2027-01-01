//! Messages, attachments, embeds, and message-input shapes.

use crate::channel::Thread;
use serde::{Deserialize, Serialize};
use zod_gen_derive::ZodSchema;

#[cfg(target_arch = "wasm32")]
use tsify_next::Tsify;

#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub enum MessageType {
	#[serde(rename = "text")]
	Text,
	#[serde(rename = "system")]
	System,
	#[serde(rename = "reply")]
	Reply,
}

impl Default for MessageType {
	fn default() -> Self {
		Self::Text
	}
}

#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct Attachment {
	pub url: String,
	pub filename: String,
	pub mime_type: String,
	pub size: u64,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub width: Option<u32>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub height: Option<u32>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct Embed {
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub title: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub description: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub url: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub thumbnail_url: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub site_name: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub color: Option<String>,
	/// Embeddable iframe URL for video platforms (YouTube, Vimeo, etc.).
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub embed_url: Option<String>,
	/// The rest is only in what a bot wrote, never in a link preview.
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub image_url: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub author_name: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub author_icon_url: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub footer: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub timestamp: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub fields: Option<Vec<EmbedField>>,
}

#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct EmbedField {
	pub name: String,
	pub value: String,
	#[serde(default)]
	pub inline: bool,
}

/// A row of buttons, or one menu, under a bot's message.
#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct ComponentRow {
	pub components: Vec<Component>,
}

/// `type` is `button` or `select`, which decides the fields that are there.
#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct Component {
	#[serde(rename = "type")]
	pub component_type: String,
	#[serde(default)]
	pub disabled: bool,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub custom_id: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub label: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub style: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub url: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub emoji: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub placeholder: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub options: Option<Vec<SelectOption>>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub min_values: Option<u32>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub max_values: Option<u32>,
}

#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct SelectOption {
	pub label: String,
	pub value: String,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub description: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub emoji: Option<String>,
	#[serde(default)]
	pub selected: bool,
}

/// The command or button a message answers.
#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct MessageInteraction {
	pub id: String,
	pub name: String,
	pub user_id: String,
}

/// Reaction summary attached to a message in list responses.
#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct ReactionSummary {
	pub value: String,
	pub count: u32,
	pub me: bool,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub kind: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub image_url: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct PollOption {
	pub id: String,
	pub text: String,
}

/// The question a message asks. Never changes once posted, except that
/// `ends_at` moves up when the poll is ended early.
#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct Poll {
	pub question: String,
	pub options: Vec<PollOption>,
	pub multiple: bool,
	pub anonymous: bool,
	pub ends_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct PollCount {
	pub option: String,
	pub count: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct PollResults {
	pub counts: Vec<PollCount>,
	/// People, not votes: with several choices these differ.
	pub voters: u32,
}

/// A message only the two people in the conversation can open.
#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct EncryptedContent {
	pub id: String,
	pub kind: String,
	pub epoch: u32,
	pub device: String,
	pub data: String,
	pub signature: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct Message {
	pub id: String,
	pub channel_id: String,
	pub sender_id: String,
	#[serde(default)]
	#[serde(rename = "type")]
	pub message_type: MessageType,
	/// Empty when `encrypted` is set.
	pub content: String,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub encrypted: Option<EncryptedContent>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub edited_at: Option<String>,
	#[serde(default)]
	pub reply_to: Vec<String>,
	#[serde(default)]
	pub attachments: Vec<Attachment>,
	#[serde(default)]
	pub embeds: Vec<Embed>,
	#[serde(default)]
	pub reactions: Vec<ReactionSummary>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub components: Option<Vec<ComponentRow>>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub interaction: Option<MessageInteraction>,
	/// Only one person sees it, and it isn't stored.
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub ephemeral: Option<bool>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub poll: Option<Poll>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub poll_results: Option<PollResults>,
	/// The options the reader picked. Only in responses to that reader.
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub poll_mine: Option<Vec<String>>,
	/// The thread that was started from this message.
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub thread: Option<Thread>,
	#[serde(default)]
	pub pinned: bool,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub signature: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub signer_did: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub signer_delegate_key: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub sender_instance_url: Option<String>,
	/// The bot that did this for the sender. Only the site sets it.
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub via_bot: Option<String>,
	/// The ID of the signed action behind it. Missing if it wasn't signed.
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub action_id: Option<String>,
	#[serde(default)]
	pub deleted: bool,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub deleted_at: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub deleted_by: Option<String>,
	pub created_at: String,
	pub updated_at: String,
	/// Only in the answer to whoever sent it: the permission without which part
	/// of it had no effect, such as `MENTION_EVERYONE`.
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub missing: Option<String>,
}

/// Body for `POST /api/channels/:id/messages`.
#[derive(Clone, Debug, Default, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct SendMessageInput {
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub content: Option<String>,
	#[serde(default)]
	pub reply_to: Vec<String>,
	#[serde(default)]
	pub attachments: Vec<Attachment>,
}

/// Body for `PATCH /api/channels/:channelId/messages/:messageId`.
#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct EditMessageInput {
	pub content: String,
}

/// Body for `POST /api/channels/:channelId/messages/:messageId/reactions`.
#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct AddReactionInput {
	pub kind: String,
	pub value: String,
	#[serde(skip_serializing_if = "Option::is_none", default)]
	pub image_url: Option<String>,
}

/// Body for `DELETE /api/channels/:channelId/messages/:messageId/reactions`.
#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct RemoveReactionInput {
	pub value: String,
}

/// Body for `POST /api/channels/:channelId/pins`.
#[derive(Clone, Debug, Serialize, Deserialize, ZodSchema)]
#[cfg_attr(target_arch = "wasm32", derive(Tsify))]
#[cfg_attr(target_arch = "wasm32", tsify(into_wasm_abi, from_wasm_abi))]
pub struct PinMessageInput {
	pub message_id: String,
}
