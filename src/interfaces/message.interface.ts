import type { ISignalResponse } from './signal.interface';
import type { IUserPublicContext } from './user.interface';

export interface IMessageResponse {
  signalId?:string|null;
  messageId: string;
  senderId: string;
  receiverId: string;
  content: string;
  isRead: boolean;
  createdAt: Date;
  updatedAt: Date;
  Signal?: ISignalResponse;
  Sender?: IUserPublicContext;
  Receiver?: IUserPublicContext;
}

export interface ILastMessage {
  content: string;
  createdAt: Date;
  isRead: boolean;
  senderId: string;
}

export interface IConversationUser {
  userId: string;
  displayName: string | null;
  isVerified: boolean;
  Profile: {
    photoUrl: string | null;
  }
}

export interface IConversation {
  conversationId: string;
  user: IConversationUser;
  lastMessage: ILastMessage;
  unreadCount: number;
}

export interface IConversationsResponse {
  conversations: IConversation[];
  total: number;
}

export interface IMarkAsReadResponse {
  message: string;
}

export interface IUnreadMessagesResponse {
  count: number;
}

export interface MessageAttributes {
  messageId: string;
  senderId: string;
  receiverId: string;
  signalId?: string | null;
  content: string;
  isRead: boolean;
  deletedFor?: string[];
  iv?: string | null;
  authTag?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface MessageCreationAttributes extends Omit<MessageAttributes, 'messageId'>, Record<string, unknown> {}
