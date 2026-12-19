import path from "node:path"
import swaggerJsdoc from "swagger-jsdoc"
import { config } from "./config"

// swagger-jsdoc uses glob patterns, which require forward slashes on Windows.
const annotationRoot = path.resolve(__dirname, "..").replace(/\\/g, "/")

const options: swaggerJsdoc.Options = {
  definition: {
    openapi: "3.0.0",
    info: {
      title: "Radar API Documentation",
      version: "1.0.0",
      description: "API documentation for Radar social networking backend",
      contact: {
        name: "Radar Team",
        email: "support@radar.com",
      },
    },
    servers: [
      {
        url: config.url,
        description: config.isProd ? "Production server" : "Development server",
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
        },
      },
      schemas: {
        Error: {
          type: "object",
          properties: {
            success: {
              type: "boolean",
              example: false,
            },
            message: {
              type: "string",
              example: "Error message",
            },
          },
        },
        User: {
          type: "object",
          properties: {
            userId: {
              type: "string",
              format: "uuid",
            },
            accountType: {
              type: "string",
              enum: ["personal", "institutional"],
              readOnly: true,
            },
            firstName: {
              type: "string",
            },
            lastName: {
              type: "string",
            },
            email: {
              type: "string",
              format: "email",
            },
            isVerified: {
              type: "boolean",
            },
            emailVerificationRequired: {
              type: "boolean",
              readOnly: true,
              description: "Whether Radar requires email verification for this account, independent of isVerified.",
            },
            username: { type: "string", nullable: true, readOnly: true },
            displayName: { type: "string", minLength: 1, maxLength: 50, nullable: true },
            isVisible: { type: "boolean", readOnly: true },
            invisibleMode: {
              type: "boolean",
            },
            lastLatitude: {
              type: "number", nullable: true, readOnly: true,
            },
            lastLongitude: {
              type: "number", nullable: true, readOnly: true,
            },
            createdAt: {
              type: "string",
              format: "date-time",
            },
          },
        },
        Profile: {
          type: "object",
          properties: {
            profileId: {
              type: "string",
              format: "uuid",
            },
            userId: {
              type: "string",
              format: "uuid",
            },
            bio: {
              type: "string",
              nullable: true,
            },
            age: {
              type: "integer",
              nullable: true,
            },
            country: {
              type: "string",
              nullable: true,
            },
            province: {
              type: "string",
              nullable: true,
            },
            photoUrl: {
              type: "string",
              nullable: true,
            },
            interests: {
              type: "array",
              items: {
                type: "string",
              },
            },
            showAge: {
              type: "boolean",
            },
            showLocation: {
              type: "boolean",
            },
            distanceRadius: {
              type: "integer",
            },
          },
        },
        Connection: {
          type: "object",
          properties: {
            connectionId: {
              type: "string",
              format: "uuid",
            },
            senderId: {
              type: "string",
              format: "uuid",
            },
            receiverId: {
              type: "string",
              format: "uuid",
            },
            status: {
              type: "string",
              enum: ["pending", "accepted", "rejected"],
            },
            createdAt: {
              type: "string",
              format: "date-time",
            },
          },
        },
        Message: {
          type: "object",
          properties: {
            messageId: {
              type: "string",
              format: "uuid",
            },
            senderId: {
              type: "string",
              format: "uuid",
            },
            receiverId: {
              type: "string",
              format: "uuid",
            },
            content: {
              type: "string",
            },
            isRead: {
              type: "boolean",
            },
            createdAt: {
              type: "string",
              format: "date-time",
            },
          },
        },
        Notification: {
          type: "object",
          properties: {
            notificationId: {
              type: "string",
              format: "uuid",
            },
            userId: {
              type: "string",
              format: "uuid",
            },
            type: {
              type: "string",
              enum: ["message", "connection_request", "connection_accept"],
            },
            message: {
              type: "string",
            },
            isRead: {
              type: "boolean",
            },
            createdAt: {
              type: "string",
              format: "date-time",
            },
          },
        },
      },
    },
    security: [
      {
        bearerAuth: [],
      },
    ],
  },
  apis: [`${annotationRoot}/routes/*.{ts,js}`, `${annotationRoot}/schemas/*.{ts,js}`],
}

export const swaggerSpec = swaggerJsdoc(options)
