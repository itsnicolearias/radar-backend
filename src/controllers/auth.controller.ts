import type { Request, Response, NextFunction } from 'express';
import type { AuthRequest } from "../middlewares/auth.middleware"
import { googleAuthSchema, linkGoogleSchema } from "../schemas/auth.schema"
import { unauthorized, validationError } from "../utils/errors"
import * as googleAuth from "../services/google-auth.service"
import * as authService from '../services/auth.service';
import type {
  RegisterUserInput,
  LoginUserInput,
  ResendVerificationEmailInput,
} from '../schemas/auth.schema';
import { config } from '../config/config';

export const register = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data: RegisterUserInput = req.body
    const result = await authService.registerUser(data)

    res.status(201).json({
      success: true,
      data: result,
    })
  } catch (error) {
    next(error)
  }
}

export const resendVerificationEmail = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { email } = req.body as ResendVerificationEmailInput;
    const result = await authService.resendVerificationEmail(email);

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const login = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data: LoginUserInput = req.body
    const result = await authService.loginUser(data)

    res.status(200).json({
      success: true,
      data: result,
    })
  } catch (error) {
    next(error)
  }
}

export const verifyEmail = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { token } = req.params

     if (typeof token !== "string") {
      return res.status(400).json({ message: "Token is required" })
    }

    const ressponse = await authService.verifyEmail(token)
    const lang = ressponse.user.language;

    return res.redirect(`${config.clientUrl}/${lang}/verified`)

  } catch (error) {
    next(error)
  }
}

export async function google(req: Request, res: Response, next: NextFunction) {
  try {
    const input = googleAuthSchema.safeParse(req.body)
    if (!input.success) throw validationError("Invalid Google authentication request")
    const data = await googleAuth.authenticateGoogle(input.data)
    res.status(data.isNewUser ? 201 : 200).json({ success: true, data })
  } catch (error) {
    next(error)
  }
}

export async function linkGoogle(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw unauthorized()
    const input = linkGoogleSchema.safeParse(req.body)
    if (!input.success) throw validationError("Invalid Google linking request")
    await googleAuth.linkGoogle(req.user.userId, input.data)
    res.status(200).json({ success: true, data: { linked: true } })
  } catch (error) {
    next(error)
  }
}
