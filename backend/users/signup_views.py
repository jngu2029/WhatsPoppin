"""Step-by-step sign-up: confirm an email with a code, then create the account.

Each step after the first sends the signup_token returned by the first step.

    POST /api/auth/signup/email/         {signup_token?, email}  -> sends a code
    POST /api/auth/signup/email/resend/  {signup_token}          -> sends a new code
    POST /api/auth/signup/email/verify/  {signup_token, code}    -> confirms it
    POST /api/auth/register/             {signup_token, ...}     -> creates the account
"""

from django.db import IntegrityError, transaction
from rest_framework.response import Response

from . import email_steps, messaging
from .models import SignupSession, User, VerificationCode
from .serializers import RegistrationSerializer


class SignupStep(email_steps.EmailStep):
    throttle_scope = "signup"
    session_model = SignupSession
    token_name = "signup_token"
    channel = VerificationCode.EMAIL
    expired_message = "Your sign-up has expired. Start again with your email."

    def send_email(self, email, code):
        messaging.send_code_email(email, code)


class SignupStart(SignupStep, email_steps.Start):
    def reject_email(self, email):
        if User.objects.filter(email__iexact=email).exists():
            return Response({"email": ["This email address is already linked to an account. Try signing in."]}, status=400)
        return None


class SignupResend(SignupStep, email_steps.Resend):
    pass


class SignupVerify(SignupStep, email_steps.Verify):
    throttle_scope = "signup_verify"


class Register(SignupStep):
    throttle_scope = "register"

    def post(self, request):
        """Create the account from a sign-up session whose email is confirmed."""
        session = self.find_session()
        if session is None:
            return self.expired_response()
        if not session.email_verified:
            return Response({"non_field_errors": ["Confirm your email first."]}, status=400)

        serializer = RegistrationSerializer(data=request.data, context={"session": session})
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                # Someone may have used this email since it was confirmed.
                if User.objects.select_for_update().filter(email__iexact=session.email).exists():
                    return Response({"non_field_errors": ["This email address is already linked to an account."], "restart": True}, status=400)
                user = serializer.save()
                SignupSession.objects.filter(pk=session.pk).delete()
        except IntegrityError:
            # Two requests raced: the other one created the account (or took the username) first.
            if User.objects.filter(email__iexact=session.email).exists():
                return Response({"non_field_errors": ["This email address is already linked to an account."], "restart": True}, status=400)
            if User.objects.filter(username__iexact=serializer.validated_data["username"]).exists():
                return Response({"username": ["This username is unavailable."]}, status=400)
            raise
        # The app sends people to the sign-in page next, so no token is issued here.
        return Response({"username": user.username}, status=201)
