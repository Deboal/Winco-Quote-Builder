import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import usersRouter from "./users";
import aircraftRouter from "./aircraft";
import ratesRouter from "./rates";
import signatoriesRouter from "./signatories";
import localsRouter from "./locals";
import linemanRouter from "./lineman";
import quotesRouter from "./quotes";
import dashboardRouter from "./dashboard";
import adminRouter from "./admin";
import documentsRouter from "./documents";
import storageRouter from "./storage";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(usersRouter);
router.use(aircraftRouter);
router.use(ratesRouter);
router.use(signatoriesRouter);
router.use(localsRouter);
router.use(linemanRouter);
router.use(quotesRouter);
router.use(dashboardRouter);
router.use(adminRouter);
router.use(documentsRouter);
router.use(storageRouter);

export default router;
