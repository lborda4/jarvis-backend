import { JarvisDocumentRejectionException } from './jarvis-document-rejection.exception';

/** Only a definitive DIAN rejection permits correcting and retrying the reserved number. */
export class JarvisDianRejectionException extends JarvisDocumentRejectionException {}
