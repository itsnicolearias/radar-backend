export interface ISignalResponse {
  signalId: string;
  senderId: string;
  note: string | null;
  viewCount?: number;
  createdAt: Date;
  expiresAt?: Date;
}
