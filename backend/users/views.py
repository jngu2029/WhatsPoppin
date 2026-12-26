from rest_framework.authtoken.models import Token
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView


class SignIn(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    def post(self, request):
        from .serializers import SignInSerializer
        serializer = SignInSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        user = serializer.validated_data["user"]
        token, _ = Token.objects.get_or_create(user=user)
        return Response({"token": token.key, "username": user.username, "first_name": user.first_name})


class AccountRole(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response({"role": request.user.role_label})


def censored_email(email):
    """Show the first 3 letters before the @, or only the first when there are 3 or fewer."""
    name, _, domain = email.rpartition("@")
    shown = name[:3] if len(name) > 3 else name[:1]
    # Always the same number of dots, so the length isn't given away.
    return f"{shown}•••••@{domain}"


class AccountDetails(APIView):
    """What the Account Settings page shows. The full email is never sent."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response({
            "username": request.user.username,
            "email": censored_email(request.user.email),
        })


class SignOut(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        Token.objects.filter(user=request.user).delete()
        return Response(status=204)
