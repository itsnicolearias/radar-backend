import express, { type Application, type Request, type Response, type NextFunction } from "express"
import cors from "cors"
import dotenv from "dotenv"

import swaggerUi from "swagger-ui-express"
import routes from "./routes"
import { handleError } from "./utils/errors"
import logger from "./utils/logger"
import { swaggerSpec } from "./config/swagger"
import { config } from "./config/config"

dotenv.config()

const app: Application = express()

// Client generators and contract tests consume the same specification as Swagger UI.
app.get("/api/openapi.json", (_req, res) => res.json(swaggerSpec))
app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec))

const whiteList: RegExp[] = [
  new RegExp(config.clientUrl), // convierte el string en RegExp
  new RegExp("localhost:3000$"),
  new RegExp("localhost:8081$"),
]

const options: cors.CorsOptions = {
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  origin: whiteList,
  credentials: true,
}

app.use(cors(options))
app.use(express.json())
app.use(express.urlencoded({ extended: true }))

app.use((_req: Request, _res: Response, next: NextFunction) => {
  _res.set("Cache-Control", "no-store")
  next()
})

app.get("/health", (_req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    message: "Server is running",
    timestamp: new Date().toISOString(),
  })
})

app.use("/api", routes)

app.use((_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  })
})

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  const boomError = handleError(error as Error)
  const fallback: Record<number, string> = {
    400: "BAD_REQUEST",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    409: "CONFLICT",
    422: "VALIDATION_ERROR",
    429: "RATE_LIMIT",
  }
  const code = boomError.output.payload.code ?? boomError.data?.code ?? fallback[boomError.output.statusCode] ?? "INTERNAL_ERROR"

  logger.error("Error occurred", {
    path: req.route?.path,
    method: req.method,
    code,
  })

  res.status(boomError.output.statusCode).json({
    success: false,
    message: boomError.message,
    code,
  })
})

export default app
