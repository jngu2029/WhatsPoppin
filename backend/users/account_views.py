"""Changes a signed-in person makes to their own account. Each one needs their password.

    POST /api/auth/account/username/      {username, current_password}
    POST /api/auth/account/password/      {current_password, password, confirm_password}
    POST /api/auth/account/email/         {current_email, email, current_password, email_change_token?}
    POST /api/auth/account/email/resend/  {email_change_token}
    POST /api/auth/account/email/verify/  {email_change_token, code}
    POST /api/auth/account/delete/        {current_password}

The email changes only once the new address is confirmed with a code.
"""

import secrets

from django.db import IntegrityError, transaction
from rest_framework.authentication import TokenAuthentication
from rest_framework.authtoken.models import Token
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import email_steps, messaging
from .models import EmailChangeSession, RecoverySession, SignupSession, User, VerificationCode
from .serializers import (
    CurrentEmailSerializer, CurrentPasswordSerializer, NewPasswordSerializer, UsernameSerializer,
)
from .sign_in_limit import clear_failures, start_attempt
from .views import censored_email


def wrong_password():
    return ValidationError({"current_password": ["Incorrect password."]})


def require_password(request, with_email=False):
    """
    Raise unless the request has this account's password (and current email, if asked for).

    Never call this inside a transaction: rolling back would also undo the
    failed attempt, and the limit on wrong passwords would stop working.
    """
    user = request.user
    serializer = (CurrentEmailSerializer if with_email else CurrentPasswordSerializer)(data=request.data)
    serializer.is_valid(raise_exception=True)
    attempt = start_attempt(user, user.username)
    if not user.check_password(serializer.validated_data["current_password"]):
        raise wrong_password()
    # Checked second, so someone without the password can't test email guesses.
    if with_email and serializer.validated_data["current_email"].lower() != user.email.lower():
        raise ValidationError({"current_email": ["This isn’t your current email address."]})
    attempt.delete()


def lock_account(user):
    """The user's locked row. Raises if the password changed since it was checked."""
    locked = User.objects.select_for_update().filter(pk=user.pk).first()
    if locked is None or locked.password != user.password:
        raise wrong_password()
    return locked


class AccountChange(APIView):
    authentication_classes = [TokenAuthentication]
    permission_classes = [IsAuthenticated]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "account_change"


class ChangeUsername(AccountChange):
    def post(self, request):
        user = request.user
        require_password(request)
        serializer = UsernameSerializer(data=request.data, context={"user": user})
        serializer.is_valid(raise_exception=True)
        user.username = serializer.validated_data["username"]
        try:
            with transaction.atomic():
                user.save(update_fields=["username"])
        except IntegrityError:  # Someone else took it after the check above.
            return Response({"username": ["This username is unavailable."]}, status=400)
        return Response({"username": user.username})


class ChangePassword(AccountChange):
    def post(self, request):
        require_password(request)
        with transaction.atomic():
            user = lock_account(request.user)
            serializer = NewPasswordSerializer(data=request.data, context={"user": user})
            serializer.is_valid(raise_exception=True)
            user.set_password(serializer.validated_data["password"])
            user.save(update_fields=["password"])
            # Every device shares one token. A new one keeps only this device signed in.
            Token.objects.filter(user=user).delete()
            token = Token.objects.create(user=user)
            clear_failures(user)
            EmailChangeSession.objects.filter(user=user).delete()
            RecoverySession.objects.filter(email=user.email).delete()
        messaging.send_password_changed_email(user.email, signed_out="your other devices")
        return Response({"token": token.key})


class EmailChangeStep(email_steps.EmailStep):
    authentication_classes = [TokenAuthentication]
    permission_classes = [IsAuthenticated]
    throttle_scope = "account_email"
    session_model = EmailChangeSession
    token_name = "email_change_token"
    channel = VerificationCode.CHANGE
    expired_message = "Your email change has expired. Start again."

    def send_email(self, email, code):
        messaging.send_email_change_code(email, code)

    def find_session(self):
        session = super().find_session()
        return session if session and session.user_id == self.request.user.pk else None


class EmailChangeStart(EmailChangeStep, email_steps.Start):
    def post(self, request):
        require_password(request, with_email=True)
        return super().post(request)

    def reject_email(self, email):
        if email == self.request.user.email.lower():
            return Response({"email": ["Enter a different email from your current one."]}, status=400)
        if User.objects.filter(email__iexact=email).exists():
            return Response({"email": ["This email address is already linked to an account."]}, status=400)
        return None

    def create_session(self):
        """Replace any other pending change, so each account has one at most."""
        with transaction.atomic():
            user = lock_account(self.request.user)
            EmailChangeSession.objects.filter(user=user).delete()
            return EmailChangeSession.objects.create(user=user, token=secrets.token_urlsafe(32))


class EmailChangeResend(EmailChangeStep, email_steps.Resend):
    pass


class EmailChangeVerify(EmailChangeStep, email_steps.Verify):
    throttle_scope = "account_email_verify"

    def code_accepted(self, session):
        try:
            with transaction.atomic():
                user = User.objects.select_for_update().filter(pk=session.user_id).first()
                # A password change or recovery cancels this, and starting again can
                # point it at another address. Either may have happened before the lock.
                if not EmailChangeSession.objects.filter(pk=session.pk, email=session.email).exists():
                    return self.expired_response()
                old_email = user.email
                user.email = session.email
                if User.objects.filter(email__iexact=user.email).exclude(pk=user.pk).exists():
                    raise IntegrityError
                user.save(update_fields=["email"])
                EmailChangeSession.objects.filter(user=user).delete()
                RecoverySession.objects.filter(email=old_email).delete()
        except IntegrityError:  # Someone used the address after the code was sent.
            EmailChangeSession.objects.filter(pk=session.pk).delete()
            return Response(
                {"non_field_errors": ["This email address is already linked to an account."], "restart": True},
                status=400,
            )
        messaging.send_email_changed_email(old_email)
        return Response({"email": censored_email(user.email)})


class DeleteAccount(AccountChange):
    def refuse_staff(self, user):
        if user.role_label:
            raise PermissionDenied(
                "Staff and admin accounts can’t be deleted in the app. "
                "Contact whatspoppin902@gmail.com for help."
            )

    def post(self, request):
        self.refuse_staff(request.user)
        require_password(request)
        with transaction.atomic():
            user = lock_account(request.user)
            self.refuse_staff(user)  # They may have been made staff a moment ago.
            email = user.email
            clear_failures(user)
            new_emails = list(EmailChangeSession.objects.filter(user=user).values_list("email", flat=True))
            VerificationCode.objects.filter(channel=VerificationCode.CHANGE, destination__in=new_emails).delete()
            VerificationCode.objects.filter(destination=email).delete()
            SignupSession.objects.filter(email=email).delete()
            RecoverySession.objects.filter(email=email).delete()
            # Also deletes everything that belongs to them, such as reports and saved spots.
            user.delete()
        messaging.send_account_deleted_email(email)
        return Response(status=204)
