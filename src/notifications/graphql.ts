/**
 * The notification settings API. Added to the schema by the self-hosted API
 * server only (spec 452 §5): the caller chooses which mail server is
 * contacted, which is right for the owner of the machine and for nobody else.
 */
import { errorAccess } from '../graphql/errorResponse'
import { findUser } from '../graphql/handlers/user'
import { StatusEnum, type InputRequest } from '../../types'
import {
  connectEmail,
  connectTelegram,
  disconnectChannel,
  getNotificationSettings,
  linkTelegramChat,
  saveAlertEvents,
  sendTest,
  type Channel,
  type EmailSettingsInput,
} from './settings'

export const NotificationsSchema = /* GraphQL */ `
  enum NotificationChannel {
    telegram
    email
  }
  type NotificationTelegram {
    botUsername: String!
    connected: Boolean!
    chatName: String
    "Open it and press Start to link the chat; null once linked."
    linkUrl: String
    "Why the last message failed; null after one goes through."
    error: String
  }
  type NotificationEmail {
    host: String!
    port: Int!
    security: String!
    user: String
    hasPassword: Boolean!
    from: String!
    to: String!
    error: String
  }
  type NotificationSettings {
    telegram: NotificationTelegram
    email: NotificationEmail
    availableEvents: [String!]!
    telegramEvents: [String!]!
    emailEvents: [String!]!
  }
  type NotificationSettingsResponse implements BasicResponse {
    status: Status
    reason: String
    data: NotificationSettings
  }
  input NotificationEmailInput {
    host: String!
    port: Int!
    "tls, starttls or none"
    security: String!
    user: String
    "Leave out to keep the saved one."
    password: String
    from: String!
    to: String!
  }
  type Query {
    getNotificationSettings: NotificationSettingsResponse
  }
  type Mutation {
    connectNotificationTelegram(token: String!): NotificationSettingsResponse
    linkNotificationTelegramChat: NotificationSettingsResponse
    connectNotificationEmail(
      input: NotificationEmailInput!
    ): NotificationSettingsResponse
    disconnectNotificationChannel(
      channel: NotificationChannel!
    ): NotificationSettingsResponse
    saveNotificationEvents(
      telegram: [String!]!
      email: [String!]!
    ): NotificationSettingsResponse
    sendTestNotification(
      channel: NotificationChannel!
    ): NotificationSettingsResponse
  }
`

const forUser =
  <A>(f: (userId: string, args: A) => Promise<unknown>) =>
  async (_parent: unknown, args: A, { token, req }: InputRequest) => {
    if (token === 'demo' || !req.user?.authorized) return errorAccess()
    const user = await findUser(token)
    if (user.status === StatusEnum.notok) return user
    return f(`${user.data._id}`, args)
  }

export const notificationResolvers = {
  Query: {
    getNotificationSettings: forUser((id) => getNotificationSettings(id)),
  },
  Mutation: {
    connectNotificationTelegram: forUser<{ token: string }>((id, a) =>
      connectTelegram(id, a.token),
    ),
    linkNotificationTelegramChat: forUser((id) => linkTelegramChat(id)),
    connectNotificationEmail: forUser<{ input: EmailSettingsInput }>((id, a) =>
      connectEmail(id, a.input),
    ),
    disconnectNotificationChannel: forUser<{ channel: Channel }>((id, a) =>
      disconnectChannel(id, a.channel),
    ),
    saveNotificationEvents: forUser<{ telegram: string[]; email: string[] }>(
      (id, a) => saveAlertEvents(id, a.telegram, a.email),
    ),
    sendTestNotification: forUser<{ channel: Channel }>((id, a) =>
      sendTest(id, a.channel),
    ),
  },
}
