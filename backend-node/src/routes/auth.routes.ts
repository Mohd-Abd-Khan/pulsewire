import { Router } from "express";
import {
  AuthControllerDeps,
  createAuthController,
} from "../controllers/auth.controller";
import {
  createGoogleOAuthController,
  GoogleOAuthControllerDeps,
} from "../controllers/googleOAuth.controller";
import { createUsersController } from "../controllers/users.controller";
import { createRequireAuthMiddleware } from "../middleware/auth.middleware";
import {
  AuthRateLimiters,
  createAuthRateLimiters,
} from "../middleware/rateLimit.middleware";

export type AuthRouterDeps = AuthControllerDeps &
  GoogleOAuthControllerDeps & {
    rateLimiters?: AuthRateLimiters;
  };

export function createAuthRouter(deps?: AuthRouterDeps): Router {
  const router = Router();
  const controller = createAuthController(deps);
  const googleOAuthController = createGoogleOAuthController(deps);
  const usersController = createUsersController({ db: deps?.db });
  const requireAuth = createRequireAuthMiddleware({
    db: deps?.db,
    config: deps?.config,
    missingUserStatus: 404,
  });
  const limiters =
    deps?.rateLimiters ?? createAuthRateLimiters({ config: deps?.config });

  router.post("/signup", limiters.signupLimiter, controller.signup);
  router.post(
    "/verify-email",
    limiters.verifyEmailLimiter,
    controller.verifyEmail
  );
  router.post("/resend-otp", limiters.resendOtpLimiter, controller.resendOtp);
  router.post("/login", limiters.loginLimiter, controller.login);
  router.post("/refresh", limiters.refreshLimiter, controller.refresh);
  router.post("/logout", controller.logout);
  router.get("/me", requireAuth, usersController.getMe);
  router.get(
    "/google",
    limiters.googleStartLimiter,
    googleOAuthController.googleStart
  );
  router.get(
    "/google/callback",
    limiters.googleCallbackLimiter,
    googleOAuthController.googleCallback
  );

  return router;
}

const authRouter = createAuthRouter();

export default authRouter;
