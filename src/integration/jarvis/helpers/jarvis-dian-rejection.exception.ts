import { BadGatewayException } from '@nestjs/common';

/** Only a definitive DIAN rejection permits correcting and retrying the reserved number. */
export class JarvisDianRejectionException extends BadGatewayException {}
