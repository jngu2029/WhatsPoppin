"""Account recovery: confirm the account's email with a code, then choose a new password.

Each step after the first sends the recovery_token returned by the first step.

    POST /api/auth/recovery/email/         {recovery_token?, email}  -> sends a code
    POST /api/auth/recovery/email/resend/  {recovery_token}          -> sends a new code
    POST /api/auth/recovery/email/verify/  {recovery_token, code}    -> confirms it
    POST /api/auth/recovery/password/      {recovery_token, password, confirm_password}
"""

from django.db import transaction
from rest_framework.authtoken.models import Token
from rest_framework.response import Response

from . import email_steps, messaging
from .models import EmailChangeSession, RecoverySession, User, VerificationCode
from .serializers import NewPasswordSerializer
from .sign_in_limit import clear_failures


def can_recover(user):
    # An admin turned this account, or its password, off on purpose.
    return user.is_active and user.has_usable_password()


class RecoveryStep(email_steps.EmailStep):
    throttle_scope = "recovery"
    session_model = RecoverySession
    token_name = "recovery_token"
    channel = VerificationCode.RECOVERY
    expired_message = "Your account recovery has expired. Start again with your email."

    def send_email(self, email, code):
        messaging.send_recovery_email(email, code)


class RecoveryStart(RecoveryStep, email_steps.Start):
    def reject_email(self, email):
        user = User.objects.filter(email__iexact=email).first()
        if user is None:
            # The app shows a "Create an account" link for this code.
            return Response({"email": ["No account exists with this email."], "code": "no_account"}, status=400)
        if not can_recover(user):
            return Response({"email": ["Password recovery isn’t available for this account."]}, status=400)
        return None


class RecoveryResend(RecoveryStep, email_steps.Resend):
    pass


class RecoveryVerify(RecoveryStep, email_steps.Verify):
    throttle_scope = "recovery_verify"


class RecoveryPassword(RecoveryStep):
    throttle_scope = "recovery_password"

    def post(self, request):
        with transaction.atomic():
            session = self.find_session()
            if session is None:
                return self.expired_response()
            if not session.email_verified:
                return Response({"non_field_errors": ["Confirm your email first."]}, status=400)
            user = User.objects.select_for_update().filter(email__iexact=session.email).first()
            # Another request may have used this session while we waited for the lock.
            if user is None or not can_recover(user) or self.find_session() is None:
                return self.expired_response()

            serializer = NewPasswordSerializer(data=request.data, context={"user": user})
            serializer.is_valid(raise_exception=True)
            user.set_password(serializer.validated_data["password"])
            user.save(update_fields=["password"])
            # Sign out every device, and let the person sign in right away.
            Token.objects.filter(user=user).delete()
            clear_failures(user)
            RecoverySession.objects.filter(email=session.email).delete()
            # An intruder may have started changing the email.
            EmailChangeSession.objects.filter(user=user).delete()
        messaging.send_password_changed_email(user.email)
        return Response({"email": user.email})
