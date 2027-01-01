import { start } from '../ground/start.tsx';
import '../styles/home.css';
import { LandingPage } from '../landing/LandingPage.tsx';

export const tree = <LandingPage name="index" />;
start(tree);
