from rest_framework.exceptions import APIException, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from authentication.registration import (
    REGISTRATION_INVALID_INPUT,
    REGISTRATION_UNAVAILABLE,
    register_user,
)
from authentication.serializers import RegistrationSerializer

REGISTRATION_SUCCESS_MESSAGE = (
    "Your registration has been submitted successfully. Your account is awaiting "
    "administrator approval. You will receive an email when your account has been "
    "reviewed and activated."
)


class RegistrationUnavailable(APIException):
    status_code = 503
    default_detail = "Registration is temporarily unavailable. Please try again later."
    default_code = "registration_unavailable"


class RegisterView(APIView):
    """Public self-registration. It never grants a role or an active status."""

    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_scope = "registration"

    def post(self, request):
        serializer = RegistrationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        result = register_user(
            full_name=data["full_name"],
            email=data["email"],
            phone=data["phone"],
            password=data["password"],
        )
        if result == REGISTRATION_INVALID_INPUT:
            raise ValidationError(
                {"password": ["The account provider did not accept this password."]}
            )
        if result == REGISTRATION_UNAVAILABLE:
            raise RegistrationUnavailable() from None
        # The same 202 response is used for a duplicate email to avoid enumeration.
        # A failed profile creation is a 503, not a false success.
        return Response(
            {"message": REGISTRATION_SUCCESS_MESSAGE, "status": "pending"},
            status=202,
        )
