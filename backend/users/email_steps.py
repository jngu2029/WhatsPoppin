"""The email steps shared by sign-up, account recovery, and email changes: send a code, then confirm it.

Each flow subclasses Start, Resend, and Verify with its own session table,
code channel, wording, and request limits.
"""

import secrets

from django.core.exceptions import ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from . import messaging, verification


class EmailStep(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]

    # Set by each flow.
    session_model = None
    token_name = None
    channel = None
    expired_message = None

    def send_email(self, email, code):
        raise NotImplementedError

    def find_session(self):
        """The unexpired session for the token in this request, or None."""
        token = self.request.data.get(self.token_name)
        if not token or not isinstance(token, str):
            return None
        session = self.session_model.objects.filter(token=token).first()
        if session is None or session.is_expired():
            return None
        return session

    def expired_response(self):
        return Response({"non_field_errors": [self.expired_message], "restart": True}, status=400)

    def progress(self, session, **extra):
        return Response({self.token_name: session.token, "email": session.email, **extra})

    def send(self, session):
        """Email a code to the session's address. Returns the response."""
        email = session.email
        try:
            record = verification.issue_code(
                self.channel, email, lambda code: self.send_email(email, code)
            )
        except verification.SendLimited as error:
            return Response(
                {
                    "detail": "Please wait before requesting another code.",
                    "resend_available_at": error.available_at.isoformat(),
                    "resends_left": 0,
                },
                status=429,
            )
        except messaging.MessagingUnavailable as error:
            return Response({"detail": str(error)}, status=503)
        return self.progress(session, **verification.status(record))


class Start(EmailStep):
    """Check the email, then send it a code. Starts a session if there isn't one yet."""

    def reject_email(self, email):
        """The response for an email that can't be used here, or None."""
        raise NotImplementedError

    def create_session(self):
        return self.session_model.objects.create(token=secrets.token_urlsafe(32))

    def post(self, request):
        session = self.find_session()
        try:
            email = verification.normalize_email(request.data.get("email"))
        except ValidationError:
            return Response({"email": ["Enter a valid email address."]}, status=400)
        rejected = self.reject_email(email)
        if rejected is not None:
            return rejected

        if session is None:
            session = self.create_session()
        if session.email != email:
            session.email, session.email_verified = email, False
            session.save()

        # Already confirmed in this session (the person went back a step): no new code needed.
        if session.email_verified:
            return self.progress(session, verified=True)
        # Going back and forward with the same email shouldn't burn a resend.
        record = verification.pending_code(self.channel, email)
        if record is not None:
            return self.progress(session, **verification.status(record))
        return self.send(session)


class Resend(EmailStep):
    def post(self, request):
        session = self.find_session()
        if session is None:
            return self.expired_response()
        if not session.email:
            return Response({"non_field_errors": ["Enter your email first."]}, status=400)
        return self.send(session)


class Verify(EmailStep):
    def code_accepted(self, session):
        """What a correct code does. Returns the response."""
        session.email_verified = True
        session.save(update_fields=["email_verified"])
        return Response({"verified": True, "email": session.email})

    def post(self, request):
        session = self.find_session()
        if session is None:
            return self.expired_response()
        if not session.email:
            return Response({"non_field_errors": ["Enter your email first."]}, status=400)
        try:
            verification.check_code(self.channel, session.email, request.data.get("code"))
        except verification.CodeRejected as error:
            return Response({"code": [str(error)]}, status=400)
        return self.code_accepted(session)
