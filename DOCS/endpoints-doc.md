# API Endpoints Documentation

This document provides a comprehensive reference for all the API endpoints, including their methods, paths, descriptions, and expected request/response types.

## Authentication (`/api/auth`)

### POST /register

- **Description:** Register a new user
- **Request Body:** `RegisterUserInput`
- **Response Type:** `IAuthResponse`
  ```json
  {
    "token": "string",
    "user": {
      "userId": "string",
      "firstName": "string",
      "lastName": "string",
      "email": "string",
      "isVerified": "boolean",
      "emailVerificationRequired": "boolean",
      "isVisible": "boolean",
      "invisibleMode": "boolean",
      "username": "string | null",
      "displayName": "string | null",
      "birthDate": "Date | null"
    }
  }
  ```

### POST /login

- **Description:** Login user
- **Request Body:** `LoginUserInput`
- **Response Type:** `IAuthResponse`
  ```json
  {
    "token": "string",
    "user": {
      "userId": "string",
      "firstName": "string",
      "lastName": "string",
      "email": "string",
      "isVerified": "boolean",
      "emailVerificationRequired": "boolean",
      "isVisible": "boolean",
      "invisibleMode": "boolean",
      "username": "string | null",
      "displayName": "string | null",
      "birthDate": "Date | null",
      "lastLatitude": "number | string | null",
      "lastLongitude": "number | string | null"
    }
  }
  ```

### POST /resend-verification

- **Description:** Resend verification email
- **Request Body:** `ResendVerificationEmailInput`
- **Response Type:** `IResendVerificationEmailResponse`
  ```json
  {
    "message": "string"
  }
  ```

### GET /verify-email/:token

- **Description:** Verify user email
- **Request Params:** `token: string`
- **Response Type:** `IVerifyEmailResponse`
  ```json
  {
    "message": "string",
    "user": {
      "userId": "string",
      "firstName": "string",
      "lastName": "string",
      "email": "string",
      "isVerified": "boolean",
      "displayName": "string | null",
      "birthDate": "Date | null"
    }
  }
  ```

## Connections (`/api/connections`)

### POST /

- **Description:** Create a new connection
- **Request Body:** `CreateConnectionInput`
- **Response Type:** `IConnectionResponse`
  ```json
  {
    "connectionId": "string",
    "senderId": "string",
    "receiverId": "string",
    "status": "ConnectionStatus",
    "createdAt": "Date",
    "updatedAt": "Date",
    "Sender": {
      "userId": "string",
      "firstName": "string",
      "lastName": "string",
      "email": "string"
    },
    "Receiver": {
      "userId": "string",
      "firstName": "string",
      "lastName": "string",
      "email": "string"
    }
  }
  ```

### GET /accepted

- **Description:** Get accepted connections
- **Response Type:** `IConnectionResponse[]`
  ```json
  [
    {
      "connectionId": "string",
      "senderId": "string",
      "receiverId": "string",
      "status": "ConnectionStatus",
      "createdAt": "Date",
      "updatedAt": "Date",
      "Sender": {
        "userId": "string",
        "firstName": "string",
        "lastName": "string",
        "email": "string"
      },
      "Receiver": {
        "userId": "string",
        "firstName": "string",
        "lastName": "string",
        "email": "string"
      }
    }
  ]
  ```

### GET /pendings

- **Description:** Get pending connections
- **Response Type:** `IConnectionResponse[]`
  ```json
  [
    {
      "connectionId": "string",
      "senderId": "string",
      "receiverId": "string",
      "status": "ConnectionStatus",
      "createdAt": "Date",
      "updatedAt": "Date",
      "Sender": {
        "userId": "string",
        "firstName": "string",
        "lastName": "string",
        "email": "string"
      },
      "Receiver": {
        "userId": "string",
        "firstName": "string",
        "lastName": "string",
        "email": "string"
      }
    }
  ]
  ```

### PATCH /:connectionId

- **Description:** Update a connection
- **Request Params:** `connectionId: string`
- **Request Body:** `UpdateConnectionInput`
- **Response Type:** `IConnectionResponse`
  ```json
  {
    "connectionId": "string",
    "senderId": "string",
    "receiverId": "string",
    "status": "ConnectionStatus",
    "createdAt": "Date",
    "updatedAt": "Date",
    "Sender": {
      "userId": "string",
      "firstName": "string",
      "lastName": "string",
      "email": "string"
    },
    "Receiver": {
      "userId": "string",
      "firstName": "string",
      "lastName": "string",
      "email": "string"
    }
  }
  ```

### DELETE /:connectionId

- **Description:** Delete a connection
- **Request Params:** `connectionId: string`
- **Response Type:** `IDeleteConnectionResponse`
  ```json
  {
    "message": "string"
  }
  ```

## Messages (`/api/messages`)

### GET /

- **Description:** Get recent conversations
- **Request Query:** `page: number`, `limit: number`, `all: boolean`
- **Response Type:** `IConversationsResponse`
  ```json
  {
    "conversations": [
      {
        "conversationId": "string",
        "user": {
          "userId": "string",
          "displayName": "string | null",
          "username": "string | null",
          "Profile": {
            "photoUrl": "string | null"
          }
        },
        "lastMessage": {
          "content": "string",
          "createdAt": "Date",
          "isRead": "boolean",
          "senderId": "string"
        },
        "unreadCount": "number"
      }
    ],
    "total": "number"
  }
  ```

### POST /

- **Description:** Create a new message
- **Request Body:** `SendMessageInput`
- **Response Type:** `IMessageResponse`
  ```json
  {
    "messageId": "string",
    "senderId": "string",
    "receiverId": "string",
    "content": "string",
    "isRead": "boolean",
    "createdAt": "Date",
    "updatedAt": "Date"
  }
  ```

### GET /:userId

- **Description:** Obtain messages with a user
- **Request Params:** `userId: string`
- **Response Type:** `IMessageResponse[]`
  ```json
  [
    {
      "messageId": "string",
      "senderId": "string",
      "receiverId": "string",
      "content": "string",
      "isRead": "boolean",
      "createdAt": "Date",
      "updatedAt": "Date"
    }
  ]
  ```

### PATCH /read

- **Description:** Mark a message as read
- **Request Body:** `MarkAsReadInput`
- **Response Type:** `IMarkAsReadResponse`
  ```json
  {
    "message": "string"
  }
  ```

### GET /unread/count

- **Description:** Obtain unread messages count
- **Response Type:** `IUnreadMessagesResponse`
  ```json
  {
    "count": "number"
  }
  ```

## Notifications (`/api/notifications`)

### GET /

- **Description:** Get all user's notifications
- **Response Type:** `INotificationResponse[]`
  ```json
  [
    {
      "notificationId": "string",
      "userId": "string",
      "type": "NotificationType",
      "message": "string",
      "isRead": "boolean",
      "createdAt": "Date",
      "updatedAt": "Date"
    }
  ]
  ```

### PATCH /read

- **Description:** Mark a notification as read
- **Request Body:** `MarkNotificationsAsReadInput`
- **Response Type:** `IMarkNotificationsAsReadResponse`
  ```json
  {
    "message": "string"
  }
  ```

### GET /unread/count

- **Description:** Get unread notifications count
- **Response Type:** `IUnreadNotificationCountResponse`
  ```json
  {
    "count": "number"
  }
  ```

### DELETE /:notificationId

- **Description:** Delete a notification
- **Request Params:** `notificationId: string`
- **Response Type:** `IDeleteNotificationResponse`
  ```json
  {
    "message": "string"
  }
  ```

## Profiles (`/api/profiles`)

### POST `/api/profile/photo`

- **Description:** Upload or replace the authenticated user's profile image.
- **Authentication:** Bearer token
- **Content-Type:** `multipart/form-data`
- **File field:** `image` (JPEG, PNG, or WebP; maximum 5 MB)
- **Response:** Returns `data.photoUrl` as the provider's secure URL and
  `data.photoStorageProvider`. Previous images are deleted only after the new image
  has been stored and the profile update has committed. A `warning` is returned if
  cleanup of the previous image fails.
- **Storage:** `IMAGE_STORAGE_PROVIDER=cloudinary` uploads to
  `radar/profile-images`; Cloudinary credentials are never sent to the client.

### GET /

- **Description:** Get my profile
- **Response Type:** `IProfileResponse`
  ```json
  {
    "profileId": "string",
    "userId": "string",
    "photoUrl": "string | null",
    "bio": "string | null",
    "location": "string | null",
    "website": "string | null",
    "birthDate": "Date | null",
    "gender": "string | null",
    "pronouns": "string | null",
    "height": "number | null",
    "zodiac": "string | null",
    "education": "string | null",
    "work": "string | null",
    "interests": "string[] | null",
    "createdAt": "Date",
    "updatedAt": "Date",
    "User": {
      "userId": "string",
      "firstName": "string",
      "lastName": "string",
      "email": "string",
      "isVerified": "boolean",
      "emailVerificationRequired": "boolean",
      "isVisible": "boolean",
      "invisibleMode": "boolean",
      "lastLatitude": "number | string | null",
      "lastLongitude": "number | string | null"
    }
  }
  ```

### POST /

- **Description:** Create my profile
- **Request Body:** `CreateProfileInput`
- **Response Type:** `IProfileResponse`
  ```json
  {
    "profileId": "string",
    "userId": "string",
    "photoUrl": "string | null",
    "bio": "string | null",
    "location": "string | null",
    "website": "string | null",
    "birthDate": "Date | null",
    "gender": "string | null",
    "pronouns": "string | null",
    "height": "number | null",
    "zodiac": "string | null",
    "education": "string | null",
    "work": "string | null",
    "interests": "string[] | null",
    "createdAt": "Date",
    "updatedAt": "Date",
    "User": {
      "userId": "string",
      "firstName": "string",
      "lastName": "string",
      "email": "string"
    }
  }
  ```

### PATCH /

- **Description:** Update my profile
- **Request Body:** `UpdateProfileInput`
- **Response Type:** `IProfileResponse`
  ```json
  {
    "profileId": "string",
    "userId": "string",
    "photoUrl": "string | null",
    "bio": "string | null",
    "location": "string | null",
    "website": "string | null",
    "birthDate": "Date | null",
    "gender": "string | null",
    "pronouns": "string | null",
    "height": "number | null",
    "zodiac": "string | null",
    "education": "string | null",
    "work": "string | null",
    "interests": "string[] | null",
    "createdAt": "Date",
    "updatedAt": "Date",
    "User": {
      "userId": "string",
      "firstName": "string",
      "lastName": "string",
      "email": "string"
    }
  }
  ```

### DELETE /

- **Description:** Delete my profile
- **Response Type:** `IDeleteProfileResponse`
  ```json
  {
    "message": "string"
  }
  ```

### POST /view

- **Description:** Record a profile view
- **Request Body:** `viewedId: string`
- **Response Type:** `IProfileViewResponse`
  ```json
  {
    "profileViewId": "string",
    "viewerId": "string",
    "viewedId": "string",
    "createdAt": "Date",
    "updatedAt": "Date",
    "Viewer": {
      "userId": "string",
      "firstName": "string",
      "lastName": "string",
      "displayName": "string | null"
    }
  }
  ```

### GET /views

- **Description:** Get users who viewed my profile
- **Response Type:** `IProfileViewResponse[]`
  ```json
  [
    {
      "profileViewId": "string",
      "viewerId": "string",
      "viewedId": "string",
      "createdAt": "Date",
      "updatedAt": "Date",
      "Viewer": {
        "userId": "string",
        "firstName": "string",
        "lastName": "string",
        "displayName": "string | null"
      }
    }
  ]
  ```

## Radar (`/api/radar`)

### GET /nearby

- **Description:** People and signals report [distance in meters with a minimum of 50](radar-privacy.md) after filtering by real distance. The province is hidden when `showLocation` is false. Event venues retain precise coordinates and distances. See [BE-02](BE-02-visibilidad-eventos.md) for event visibility and plan limits.
- **Request Query:** `latitude: number`, `longitude: number`, `radius?: number` (meters, default 1000)
- **Response Type:** `IRadarNearbyResponse`
  ```json
  {
    "users": [
      {
        "userId": "string",
        "username": "string | null",
        "displayName": "string | null",
        "distance": 50,
        "lastLatitude": null,
        "lastLongitude": null,
        "Profile": {
          "province": null,
          "showLocation": false,
          "photoUrl": "string | null",
          "bio": "string | null",
          "age": "number | null",
          "interests": "string[] | null"
        }
      }
    ],
    "events": [],
    "signals": [
      {
        "signalId": "string",
        "senderId": "string",
        "note": "string | null",
        "createdAt": "Date",
        "distance": 50,
        "Sender": { "userId": "string", "displayName": "string | null", "Profile": { "photoUrl": "string | null" } }
      }
    ]
  }
  ```

## Signals (`/api/signals`)

### POST /send

- **Description:** Send a signal
- **Request Body:** `note?: string`
- **Response Type:** `ISignalResponse`
  ```json
  {
    "signalId": "string",
    "senderId": "string",
    "note": "string | null",
    "createdAt": "Date",
    "updatedAt": "Date"
  }
  ```

## Users (`/api/users`)

### GET /

- **Description:** Get logged user
- **Response Type:** `IUserResponse`
  ```json
  {
    "userId": "string",
    "firstName": "string",
    "lastName": "string",
    "email": "string",
    "displayName": "string | null",
    "birthDate": "Date | null",
    "isVerified": "boolean",
    "emailVerificationRequired": "boolean",
    "invisibleMode": "boolean",
    "isVisible": "boolean",
    "lastLatitude": "number | null",
    "lastLongitude": "number | null",
    "lastSeenAt": "Date | null",
    "createdAt": "Date",
    "updatedAt": "Date",
    "Profile": {
      "profileId": "string",
      "userId": "string",
      "photoUrl": "string | null",
      "bio": "string | null",
      "location": "string | null",
      "website": "string | null",
      "birthDate": "Date | null",
      "gender": "string | null",
      "pronouns": "string | null",
      "height": "number | null",
      "zodiac": "string | null",
      "education": "string | null",
      "work": "string | null",
      "interests": "string[] | null",
      "createdAt": "Date",
      "updatedAt": "Date",
      "User": {
        "userId": "string",
        "firstName": "string",
        "lastName": "string",
        "email": "string"
      }
    }
  }
  ```

### PATCH /

- **Description:** Update logged user
- **Request Body:** `UpdateUserInput`
- **Response Type:** `IUpdateUserResponse`
  ```json
  {
    "userId": "string",
    "firstName": "string",
    "lastName": "string",
    "email": "string",
    "displayName": "string | null",
    "birthDate": "Date | null",
    "invisibleMode": "boolean",
    "isVisible": "boolean"
  }
  ```

### PATCH /location

- **Description:** Update user location
- **Request Body:** `latitude`, `longitude` and optional `activateRadar` and `noticeVersion`. See [activation and errors](radar-privacy.md).
- **Response Type:** `IUpdateLocationResponse`
  ```json
  {
    "userId": "string",
    "latitude": "number | null",
    "longitude": "number | null",
    "isVisible": "boolean",
    "invisibleMode": "boolean",
    "lastSeenAt": "Date"
  }
  ```

### PATCH /visibility

- **Description:** Toggle user visibility
- **Request Body:** `ToggleVisibilityInput`
- **Response Type:** `IToggleVisibilityResponse`
  ```json
  {
    "userId": "string",
    "isVisible": "boolean"
  }
  ```
