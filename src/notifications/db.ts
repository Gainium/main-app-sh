/**
 * Self-hosted notification settings, one document per user (spec 452).
 * Declared here and not with the shared collections: only the self-hosted API
 * process loads this file, so no other edition gets the collection.
 */
import { model, Schema } from 'mongoose'
import DB from '../db'
import type { AlertKind } from './events'
import type { SchemaI } from '../../types'

export type EmailSecurity = 'tls' | 'starttls' | 'none'

export interface NotificationSettingsSchema extends SchemaI {
  userId: string
  telegram?: {
    /** Ciphertext. */
    token: string
    botUsername: string
    /** Waiting for `/start <linkCode>`; cleared once a chat is linked. */
    linkCode?: string | null
    chatId?: string | null
    chatName?: string | null
  } | null
  email?: {
    host: string
    port: number
    security: EmailSecurity
    user?: string | null
    /** Ciphertext. */
    password?: string | null
    from: string
    to: string
  } | null
  /** Absent until the channel is connected for the first time. */
  telegramEvents?: AlertKind[] | null
  emailEvents?: AlertKind[] | null
  telegramError?: string | null
  emailError?: string | null
}

const schema = new Schema<NotificationSettingsSchema>({
  userId: { type: String, required: true, unique: true },
  telegram: { type: Object, default: null },
  email: { type: Object, default: null },
  telegramEvents: { type: [String], default: undefined },
  emailEvents: { type: [String], default: undefined },
  telegramError: { type: String, default: null },
  emailError: { type: String, default: null },
  created: { type: Date, default: Date.now },
  updated: { type: Date, default: Date.now },
})

export const notificationSettingsDb = new DB(
  model<NotificationSettingsSchema>('notificationSettings', schema),
)
