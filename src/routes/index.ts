import { Router } from "express"
import authRoutes from "./auth.routes"
import userRoutes from "./user.routes"
import profileRoutes from "./profile.routes"
import connectionRoutes from "./connection.routes"
import messageRoutes from "./message.routes"
import conversationRoutes from "./conversation.routes"
import notificationRoutes from "./notification.routes"
import radarRoutes from "./radar.routes";
import eventRoutes from "./event.routes";
import importedEventRoutes from "./imported-event.routes";
import placeRoutes from "./place.routes";
import signalRoutes from "./signal.routes";
import { getSignedUrl } from "../controllers/file-upload.controller"
import { authenticate } from "../middlewares/auth.middleware"

const router = Router();

router.use("/auth", authRoutes);
router.use("/users", userRoutes);
router.use("/profile", profileRoutes);
router.use("/connections", connectionRoutes);
router.use("/messages", messageRoutes);
router.use("/conversations", conversationRoutes);
router.use("/notifications", notificationRoutes);
router.use("/radar", radarRoutes);
router.use("/events", eventRoutes);
router.use("/admin/events", importedEventRoutes);
router.use("/places", placeRoutes);
router.use("/signals", signalRoutes);
router.get('/get-signed-url', authenticate, getSignedUrl)

export default router;
