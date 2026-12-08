import {
  CanActivate,
  ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

// This guard is used to restrict access to certain routes in the application to only be available in development or test environments. If the application is running in any other environment, it will throw a NotFoundException, effectively preventing access to those routes.
@Injectable()
export class DemoPaymentsGuard implements CanActivate {
  canActivate(_context: ExecutionContext): boolean {
    if (!['development', 'test'].includes(process.env.NODE_ENV ?? '')) {
      throw new NotFoundException();
    }

    return true;
  }
}
